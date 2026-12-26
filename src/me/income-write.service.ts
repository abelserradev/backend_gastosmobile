import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BcvRateService } from '../bcv/bcv-rate.service';
import type { AuthUserPayload } from '../common/types/auth-user.payload';
import {
  formatYmdInCaracas,
  parseYmdToUtcNoon,
} from '../common/utils/caracas-date';
import {
  incomeDb,
  type IncomeEntryWithSourceRow,
} from '../prisma/prisma-income.accessor';
import { PrismaService } from '../prisma/prisma.service';
import { CreateIncomeDto } from './dto/create-income.dto';
import { UpdateIncomeFieldsDto } from './dto/update-income-fields.dto';
import { findIncomeSourceOrThrow } from './income-source-lookup.util';
import { mapIncomeToResponse } from './me.mappers';
import { toReferenceMonthDate } from './me.mappers';
import {
  getBudgetCyclePrefForUser,
  resolveMovementReferenceMonthYmd,
} from './me-lookup.util';
import {
  buildCanonicalUsdPatchForDay,
  movementRateYmd,
} from './utils/bcv-amount-update.util';
import { buildMoneyEntryCoreUpdateFields } from './utils/money-entry-update.util';

/** Alta y edición de ingresos fuera de MeService, para que el día BCV quede bajo el gate de complejidad. */
@Injectable()
export class IncomeWriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bcv: BcvRateService,
  ) {}

  async createIncome(user: AuthUserPayload, dto: CreateIncomeDto) {
    const userId = user.userId;
    const sourceId = await findIncomeSourceOrThrow(this.prisma, userId, {
      id: dto.sourceId,
      name: dto.sourceName,
    });
    const pref = await getBudgetCyclePrefForUser(this.prisma, userId);
    const refStr = resolveMovementReferenceMonthYmd(pref, dto.referenceMonth);
    // El alta sigue la fecha del movimiento, no el día de captura (S13).
    const rateYmd = dto.receivedDate ?? formatYmdInCaracas();
    const bcvAmount = await buildCanonicalUsdPatchForDay(
      this.bcv,
      rateYmd,
      dto.amount,
      dto.amountCurrency,
    );
    const row = (await incomeDb(this.prisma).incomeEntry.create({
      data: {
        userId,
        sourceId,
        title: dto.title.trim(),
        description: dto.description?.trim() ?? '',
        amount: bcvAmount.amount,
        referenceMonth: toReferenceMonthDate(refStr),
        receivedDate: parseYmdToUtcNoon(rateYmd),
        bcvRateApplied: bcvAmount.bcvRateApplied,
        bcvRateDate: bcvAmount.bcvRateDate,
      },
      include: { source: true },
    })) as IncomeEntryWithSourceRow;
    return mapIncomeToResponse(row);
  }

  async updateIncomeFields(
    user: AuthUserPayload,
    incomeId: string,
    dto: UpdateIncomeFieldsDto,
  ) {
    const db = incomeDb(this.prisma);
    const row = (await db.incomeEntry.findFirst({
      where: { id: incomeId, userId: user.userId },
    })) as IncomeEntryWithSourceRow | null;
    if (!row) {
      throw new NotFoundException('Ingreso no encontrado');
    }
    const rateYmd = movementRateYmd(row.receivedDate);
    const data: Prisma.IncomeEntryUpdateInput = {
      ...(await buildMoneyEntryCoreUpdateFields(this.bcv, dto, rateYmd)),
    };
    if (dto.sourceName?.trim()) {
      const sourceId = await findIncomeSourceOrThrow(this.prisma, user.userId, {
        name: dto.sourceName,
      });
      data.source = { connect: { id: sourceId } };
    }
    if (Object.keys(data).length === 0) {
      throw new BadRequestException(
        'Indica qué cambiar (monto, título o fuente)',
      );
    }
    const updated = (await db.incomeEntry.update({
      where: { id: incomeId },
      data,
      include: { source: true },
    })) as IncomeEntryWithSourceRow;
    return mapIncomeToResponse(updated);
  }
}
