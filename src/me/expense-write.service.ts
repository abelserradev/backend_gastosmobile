import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuditEventTypes } from '../audit/audit.types';
import { BcvRateService } from '../bcv/bcv-rate.service';
import type { AuthUserPayload } from '../common/types/auth-user.payload';
import {
  formatYmdInCaracas,
  parseYmdToUtcNoon,
} from '../common/utils/caracas-date';
import { detectarMimeComprobante } from '../common/utils/image-magic.util';
import { PrismaService } from '../prisma/prisma.service';
import { CreateExpenseDto } from './dto/create-expense.dto';
import { CreateExpenseWithReceiptDto } from './dto/create-expense-with-receipt.dto';
import { UpdateExpenseFieldsDto } from './dto/update-expense-fields.dto';
import {
  assertSameIdempotencyBody,
  EXPENSE_CREATE_ENDPOINT,
  EXPENSE_RECEIPT_CREATE_ENDPOINT,
  hashExpenseCreateBody,
  hashReceiptCreateBody,
  isUniqueConstraintError,
  newExpenseId,
  normalizeIdempotencyKey,
  type ExpenseCreateResult,
} from './expense-create-idempotency.util';
import { ExpenseComparisonRulesService } from './expense-comparison-rules.service';
import {
  EXPENSE_RESPONSE_INCLUDE,
  mapExpenseToResponse,
  toReferenceMonthDate,
} from './me.mappers';
import {
  getBudgetCyclePrefForUser,
  resolveCategoryId,
  resolveMovementReferenceMonthYmd,
  resolveProfileId,
} from './me-lookup.util';
import {
  buildCanonicalUsdPatchForDay,
  movementRateYmd,
} from './utils/bcv-amount-update.util';
import { buildMoneyEntryCoreUpdateFields } from './utils/money-entry-update.util';

type ExpenseResponse = ReturnType<typeof mapExpenseToResponse>;

type IdempotencyRow = {
  requestHash: string;
  expenseId: string;
};

// El cliente de transacción expone los mismos delegates; el union rompe el include tipado.
type ExpenseWriteDb = PrismaService;

type ExpenseDraft = {
  profileId: string;
  categoryId: string;
  title: string;
  description: string;
  amount: Prisma.Decimal;
  referenceMonth: Date;
  paymentDate: Date;
  bcvRateApplied: Prisma.Decimal;
  bcvRateDate: Date;
  amountCurrency: CreateExpenseDto['amountCurrency'];
  receiptImage?: Uint8Array<ArrayBuffer>;
  receiptMime?: 'image/jpeg' | 'image/png' | 'image/webp';
};

const REPLAY_WAIT_MS = 50;
const REPLAY_WAIT_TRIES = 40;

@Injectable()
export class ExpenseWriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bcv: BcvRateService,
    private readonly audit: AuditService,
    private readonly expenseComparisonRules: ExpenseComparisonRulesService,
  ) {}

  async createExpense(
    user: AuthUserPayload,
    dto: CreateExpenseDto,
    idempotencyKey?: string,
  ): Promise<ExpenseCreateResult<ExpenseResponse>> {
    // BCV y lookups salen de la transacción: el claim no debe esperar la red.
    const draft = await this.prepareManualExpense(user, dto);
    const key = normalizeIdempotencyKey(idempotencyKey);
    if (!key) {
      const expense = await this.insertExpense(user.userId, draft);
      return { expense, replayed: false };
    }
    const requestHash = hashExpenseCreateBody(this.manualCreateHashFields(dto));
    return this.createWithIdempotency({
      user,
      endpoint: EXPENSE_CREATE_ENDPOINT,
      key,
      requestHash,
      persist: (expenseId, db) =>
        this.insertExpense(user.userId, draft, expenseId, db),
    });
  }

  async createExpenseWithReceipt(
    user: AuthUserPayload,
    dto: CreateExpenseWithReceiptDto,
    imageBuffer: Buffer,
    idempotencyKey?: string,
  ): Promise<ExpenseCreateResult<ExpenseResponse>> {
    const receiptMime = this.requireReceiptMime(imageBuffer);
    const draft = await this.prepareReceiptExpense(
      user,
      dto,
      imageBuffer,
      receiptMime,
    );
    const key = normalizeIdempotencyKey(idempotencyKey);
    if (!key) {
      const expense = await this.insertExpense(user.userId, draft);
      return { expense, replayed: false };
    }
    const requestHash = hashReceiptCreateBody(
      this.receiptCreateHashFields(dto),
      imageBuffer,
    );
    return this.createWithIdempotency({
      user,
      endpoint: EXPENSE_RECEIPT_CREATE_ENDPOINT,
      key,
      requestHash,
      persist: (expenseId, db) =>
        this.insertExpense(user.userId, draft, expenseId, db),
    });
  }

  async updateExpenseFields(
    user: AuthUserPayload,
    expenseId: string,
    dto: UpdateExpenseFieldsDto,
  ) {
    const row = await this.prisma.expense.findFirst({
      where: { id: expenseId, profile: { userId: user.userId } },
    });
    if (!row) {
      throw new NotFoundException('Gasto no encontrado');
    }
    this.expenseComparisonRules.assertAmountEditAllowed(row, dto);
    const rateYmd = movementRateYmd(row.paymentDate);
    const data: Prisma.ExpenseUpdateInput = {
      ...(await buildMoneyEntryCoreUpdateFields(this.bcv, dto, rateYmd)),
    };
    if (dto.categoryName?.trim()) {
      const categoryId = await resolveCategoryId(this.prisma, user.userId, {
        name: dto.categoryName,
      });
      data.category = { connect: { id: categoryId } };
    }
    if (Object.keys(data).length === 0) {
      throw new BadRequestException(
        'Indica qué cambiar (monto, título o categoría)',
      );
    }
    const updated = await this.prisma.expense.update({
      where: { id: expenseId },
      data,
      include: EXPENSE_RESPONSE_INCLUDE,
    });
    this.recordExpenseEvent(
      AuditEventTypes.expense.updated,
      user.userId,
      expenseId,
      updated.profileId,
      {
        title: data.title,
        amount: data.amount ? Number(data.amount) : undefined,
        amountCurrency: dto.amountCurrency,
        categoryName: updated.category?.name,
      },
    );
    return mapExpenseToResponse(updated);
  }

  private async createWithIdempotency(args: {
    user: AuthUserPayload;
    endpoint: string;
    key: string;
    requestHash: string;
    persist: (
      expenseId: string,
      db: ExpenseWriteDb,
    ) => Promise<ExpenseResponse>;
  }): Promise<ExpenseCreateResult<ExpenseResponse>> {
    const existing = await this.findIdempotency(
      args.user.userId,
      args.endpoint,
      args.key,
    );
    if (existing) {
      return this.replayWhenReady(
        args.user.userId,
        args.endpoint,
        args.key,
        args.requestHash,
      );
    }
    const expenseId = newExpenseId();
    try {
      // Claim y alta van juntos: el FK de expenseId es diferible al commit.
      const expense = await this.prisma.$transaction(async (tx) => {
        await this.claimIdempotency(
          {
            userId: args.user.userId,
            endpoint: args.endpoint,
            idempotencyKey: args.key,
            requestHash: args.requestHash,
            expenseId,
          },
          tx as unknown as PrismaService,
        );
        return args.persist(expenseId, tx as unknown as PrismaService);
      });
      return { expense, replayed: false };
    } catch (err) {
      if (!isUniqueConstraintError(err)) {
        throw err;
      }
      return this.replayWhenReady(
        args.user.userId,
        args.endpoint,
        args.key,
        args.requestHash,
      );
    }
  }

  /**
   * El claim se graba antes del gasto para que el unique corte el doble submit.
   * El replay espera a que el ganador termine de persistir la fila.
   */
  private async replayWhenReady(
    userId: string,
    endpoint: string,
    key: string,
    requestHash: string,
  ): Promise<ExpenseCreateResult<ExpenseResponse>> {
    for (let attempt = 0; attempt < REPLAY_WAIT_TRIES; attempt += 1) {
      const row = await this.findIdempotency(userId, endpoint, key);
      if (row) {
        assertSameIdempotencyBody(row.requestHash, requestHash);
        const found = await this.prisma.expense.findFirst({
          where: { id: row.expenseId, profile: { userId } },
          include: EXPENSE_RESPONSE_INCLUDE,
        });
        if (found) {
          return { expense: mapExpenseToResponse(found), replayed: true };
        }
      }
      await sleep(REPLAY_WAIT_MS);
    }
    throw new NotFoundException('Gasto no encontrado');
  }

  private requireReceiptMime(
    imageBuffer: Buffer,
  ): 'image/jpeg' | 'image/png' | 'image/webp' {
    const receiptMime = detectarMimeComprobante(imageBuffer);
    if (!receiptMime) {
      throw new BadRequestException('Solo se aceptan JPG, PNG o WebP');
    }
    return receiptMime;
  }

  private async prepareManualExpense(
    user: AuthUserPayload,
    dto: CreateExpenseDto,
  ): Promise<ExpenseDraft> {
    const userId = user.userId;
    const categoryId = await resolveCategoryId(this.prisma, userId, {
      id: dto.categoryId,
      name: dto.categoryName,
    });
    const profileId = await resolveProfileId(
      this.prisma,
      userId,
      dto.profileId,
    );
    const pref = await getBudgetCyclePrefForUser(this.prisma, userId);
    const refStr = resolveMovementReferenceMonthYmd(pref, dto.referenceMonth);
    const rateYmd = dto.paymentDate ?? formatYmdInCaracas();
    const bcvAmount = await buildCanonicalUsdPatchForDay(
      this.bcv,
      rateYmd,
      dto.amount,
      dto.amountCurrency,
    );
    return {
      profileId,
      categoryId,
      title: dto.title.trim(),
      description: dto.description?.trim() ?? '',
      amount: bcvAmount.amount,
      referenceMonth: toReferenceMonthDate(refStr),
      paymentDate: parseYmdToUtcNoon(rateYmd),
      bcvRateApplied: bcvAmount.bcvRateApplied,
      bcvRateDate: bcvAmount.bcvRateDate,
      amountCurrency: dto.amountCurrency,
    };
  }

  private async prepareReceiptExpense(
    user: AuthUserPayload,
    dto: CreateExpenseWithReceiptDto,
    imageBuffer: Buffer,
    receiptMime: 'image/jpeg' | 'image/png' | 'image/webp',
  ): Promise<ExpenseDraft> {
    const userId = user.userId;
    const categoryId = await resolveCategoryId(this.prisma, userId, {
      name: dto.categoryName,
    });
    const profileId = await resolveProfileId(this.prisma, userId, undefined);
    const rateYmd = dto.paymentDate ?? formatYmdInCaracas();
    const pref = await getBudgetCyclePrefForUser(this.prisma, userId);
    const refStr = resolveMovementReferenceMonthYmd(pref);
    const bcvAmount = await buildCanonicalUsdPatchForDay(
      this.bcv,
      rateYmd,
      dto.amount,
      dto.amountCurrency,
    );
    return {
      profileId,
      categoryId,
      title: dto.title?.trim() || `Comprobante · ${rateYmd}`,
      description: '',
      amount: bcvAmount.amount,
      referenceMonth: toReferenceMonthDate(refStr),
      paymentDate: parseYmdToUtcNoon(rateYmd),
      bcvRateApplied: bcvAmount.bcvRateApplied,
      bcvRateDate: bcvAmount.bcvRateDate,
      amountCurrency: dto.amountCurrency,
      receiptImage: new Uint8Array(imageBuffer),
      receiptMime,
    };
  }

  private async insertExpense(
    userId: string,
    draft: ExpenseDraft,
    expenseId?: string,
    db: ExpenseWriteDb = this.prisma,
  ): Promise<ExpenseResponse> {
    const row = await db.expense.create({
      data: {
        ...(expenseId ? { id: expenseId } : {}),
        profileId: draft.profileId,
        categoryId: draft.categoryId,
        title: draft.title,
        description: draft.description,
        amount: draft.amount,
        referenceMonth: draft.referenceMonth,
        paymentDate: draft.paymentDate,
        bcvRateApplied: draft.bcvRateApplied,
        bcvRateDate: draft.bcvRateDate,
        ...(draft.receiptImage
          ? { receiptImage: draft.receiptImage, receiptMime: draft.receiptMime }
          : {}),
      },
      include: EXPENSE_RESPONSE_INCLUDE,
    });
    const mapped = mapExpenseToResponse(row);
    this.recordExpenseEvent(
      AuditEventTypes.expense.created,
      userId,
      mapped.id,
      draft.profileId,
      {
        title: mapped.title,
        amount: mapped.amount,
        amountCurrency: draft.amountCurrency,
        categoryName: mapped.category,
        ...(draft.receiptMime ? { hasReceipt: true } : {}),
      },
    );
    return mapped;
  }

  private findIdempotency(
    userId: string,
    endpoint: string,
    idempotencyKey: string,
  ): Promise<IdempotencyRow | null> {
    return this.prisma.expenseCreateIdempotency.findUnique({
      where: {
        userId_endpoint_idempotencyKey: { userId, endpoint, idempotencyKey },
      },
    });
  }

  private claimIdempotency(
    data: {
      userId: string;
      endpoint: string;
      idempotencyKey: string;
      requestHash: string;
      expenseId: string;
    },
    db: ExpenseWriteDb,
  ): Promise<unknown> {
    return db.expenseCreateIdempotency.create({ data });
  }

  private manualCreateHashFields(dto: CreateExpenseDto) {
    return {
      title: dto.title,
      description: dto.description,
      amount: dto.amount,
      amountCurrency: dto.amountCurrency,
      categoryId: dto.categoryId,
      categoryName: dto.categoryName,
      paymentDate: dto.paymentDate,
      profileId: dto.profileId,
      referenceMonth: dto.referenceMonth,
    };
  }

  private receiptCreateHashFields(dto: CreateExpenseWithReceiptDto) {
    return {
      title: dto.title,
      amount: dto.amount,
      amountCurrency: dto.amountCurrency,
      categoryName: dto.categoryName,
      paymentDate: dto.paymentDate,
    };
  }

  private recordExpenseEvent(
    eventType: string,
    userId: string,
    expenseId: string,
    profileId: string | undefined,
    payload: Record<string, unknown>,
  ): void {
    void this.audit
      .recordDomainEvent({
        stream: 'expense',
        eventType,
        entityId: expenseId,
        profileId,
        userId,
        payload,
      })
      .catch(() => {
        // Fail-open: la auditoría no debe fallar el alta ni la edición.
      });
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
