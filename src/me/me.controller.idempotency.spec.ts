import {
  BadRequestException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import * as jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { AuditService } from '../audit/audit.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtStrategy } from '../auth/jwt.strategy';
import { BcvRateService } from '../bcv/bcv-rate.service';
import { CacheService } from '../common/cache/cache.service';
import { ApiKeyGuard } from '../common/guards/api-key.guard';
import { ResendEmailService } from '../email/resend-email.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProfileCollaboratorService } from '../profile-collaborators/profile-collaborator.service';
import { ExpenseComparisonRulesService } from './expense-comparison-rules.service';
import { MeController } from './me.controller';
import { MeService } from './me.service';
import { ExpenseWriteService } from './expense-write.service';
import { IncomeWriteService } from './income-write.service';
import { PaymentComparisonService } from '../payment-comparison/payment-comparison.service';

const TEST_API_KEY = 'hardening-test-api-key';
const TEST_JWT_SECRET = randomBytes(24).toString('hex');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const JPEG_OTHER = Buffer.from([
  0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10, 0x4a, 0x46,
]);

type IdempotencyRow = {
  userId: string;
  endpoint: string;
  idempotencyKey: string;
  requestHash: string;
  expenseId: string;
};

function bearer(userId: string): string {
  return jwt.sign(
    { sub: userId, email: `${userId}@test.com` },
    TEST_JWT_SECRET,
  );
}

function amountText(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'string') {
    return String(value);
  }
  if (value && typeof value === 'object' && 'toString' in value) {
    return (value as { toString: () => string }).toString();
  }
  return '10';
}

function expenseFromData(data: Record<string, unknown>, id: string) {
  return {
    id,
    profileId: data.profileId ?? 'p1',
    profile: { name: 'Fam' },
    title: data.title ?? 'Gasto',
    description: data.description ?? '',
    amount: { toString: () => amountText(data.amount) },
    isPaid: false,
    referenceMonth:
      (data.referenceMonth as Date) ?? new Date('2026-10-01T12:00:00.000Z'),
    paymentDate:
      (data.paymentDate as Date) ?? new Date('2026-10-21T12:00:00.000Z'),
    bcvRateApplied: data.bcvRateApplied ?? { toString: () => '40' },
    bcvRateDate:
      (data.bcvRateDate as Date) ?? new Date('2026-10-21T12:00:00.000Z'),
    paidByDisplayName: null,
    paidAt: null,
    paidByMemberId: null,
    category: { name: 'Hogar' },
    receiptImage: data.receiptImage ?? null,
    receiptMime: data.receiptMime ?? null,
  };
}

function compoundKey(row: {
  userId: string;
  endpoint: string;
  idempotencyKey: string;
}): string {
  return `${row.userId}::${row.endpoint}::${row.idempotencyKey}`;
}

describe('Idempotencia de alta de gastos (S18–S21, S26–S27)', () => {
  let app: INestApplication;
  const expenses = new Map<string, ReturnType<typeof expenseFromData>>();
  const idempotency = new Map<string, IdempotencyRow>();
  let createCount = 0;

  const prisma = {
    userPreference: { findUnique: jest.fn() },
    profile: { findFirst: jest.fn() },
    category: { upsert: jest.fn(), findFirst: jest.fn() },
    expense: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    expenseCreateIdempotency: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      upsert: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  const cache = {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
  };
  const bcv = {
    getVesPerUsdForCalendarDay: jest.fn().mockResolvedValue({
      vesPerUsd: { toString: () => '40' },
      rateDate: new Date('2026-10-21T12:00:00.000Z'),
    }),
  };

  beforeAll(async () => {
    process.env.SECRET_API_KEY = TEST_API_KEY;
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        PassportModule.register({ defaultStrategy: 'jwt' }),
      ],
      controllers: [MeController],
      providers: [
        MeService,
        ExpenseWriteService,
        IncomeWriteService,
        ExpenseComparisonRulesService,
        JwtStrategy,
        JwtAuthGuard,
        ApiKeyGuard,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: PrismaService, useValue: prisma },
        { provide: BcvRateService, useValue: bcv },
        { provide: CacheService, useValue: cache },
        { provide: ResendEmailService, useValue: {} },
        { provide: ProfileCollaboratorService, useValue: {} },
        {
          provide: AuditService,
          useValue: {
            logBackend: jest.fn(),
            recordDomainEvent: jest.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    expenses.clear();
    idempotency.clear();
    createCount = 0;
    jest.clearAllMocks();
    prisma.userPreference.findUnique.mockResolvedValue({
      budgetCycleMode: 'calendar_month',
      budgetCutoffDay: 1,
    });
    prisma.profile.findFirst.mockResolvedValue({ id: 'p1' });
    prisma.category.upsert.mockResolvedValue({ id: 'c1', name: 'Hogar' });
    prisma.$transaction.mockImplementation(
      (fn: (tx: typeof prisma) => unknown) => Promise.resolve(fn(prisma)),
    );
    prisma.expense.create.mockImplementation(({ data }) => {
      createCount += 1;
      const id = (data.id as string | undefined) ?? `exp-${createCount}`;
      const row = expenseFromData(data, id);
      expenses.set(id, row);
      return Promise.resolve(row);
    });
    prisma.expense.findUnique.mockImplementation(({ where }) =>
      Promise.resolve(expenses.get(where.id) ?? null),
    );
    prisma.expense.findFirst.mockImplementation(({ where }) =>
      Promise.resolve(expenses.get(where.id) ?? null),
    );

    const lookup = (where: {
      userId_endpoint_idempotencyKey?: IdempotencyRow;
      userId?: string;
      endpoint?: string;
      idempotencyKey?: string;
    }) => {
      const parts = where.userId_endpoint_idempotencyKey ?? where;
      if (!parts.userId || !parts.endpoint || !parts.idempotencyKey) {
        return null;
      }
      return idempotency.get(compoundKey(parts as IdempotencyRow)) ?? null;
    };
    prisma.expenseCreateIdempotency.findUnique.mockImplementation(({ where }) =>
      Promise.resolve(lookup(where)),
    );
    prisma.expenseCreateIdempotency.findFirst.mockImplementation(({ where }) =>
      Promise.resolve(lookup(where ?? {})),
    );
    prisma.expenseCreateIdempotency.create.mockImplementation(({ data }) => {
      const key = compoundKey(data);
      if (idempotency.has(key)) {
        const err = Object.assign(new Error('Unique constraint'), {
          code: 'P2002',
        });
        return Promise.reject(err);
      }
      idempotency.set(key, data);
      return Promise.resolve(data);
    });
    prisma.expenseCreateIdempotency.upsert.mockImplementation(
      ({ where, create, update }) => {
        const existing = lookup(where);
        if (existing) {
          const next = { ...existing, ...update };
          idempotency.set(compoundKey(existing), next);
          return Promise.resolve(next);
        }
        idempotency.set(compoundKey(create), create);
        return Promise.resolve(create);
      },
    );
  });

  function authed(userId = 'u1') {
    return {
      Authorization: `Bearer ${bearer(userId)}`,
      'X-API-KEY': TEST_API_KEY,
    };
  }

  const createBody = {
    title: 'Cafe',
    amount: 10,
    amountCurrency: 'USD',
    categoryName: 'Hogar',
  };

  it('test_s18_expense_create_without_idempotency_key_still_creates', async () => {
    const actual = await request(app.getHttpServer())
      .post('/api/me/expenses')
      .set(authed())
      .send(createBody);

    expect(actual.status).toBe(201);
    expect(actual.body.id).toBeDefined();
    expect(createCount).toBe(1);

    const blank = await request(app.getHttpServer())
      .post('/api/me/expenses')
      .set(authed())
      .set('Idempotency-Key', '   ')
      .send({ ...createBody, title: 'Cafe 2' });

    expect(blank.status).toBe(201);
    expect(createCount).toBe(2);
  });

  it('test_s27_post_me_expenses_without_new_header_still_creates', async () => {
    const actual = await request(app.getHttpServer())
      .post('/api/me/expenses')
      .set(authed())
      .send({
        title: 'Mercado',
        amount: 25,
        amountCurrency: 'USD',
        categoryName: 'Hogar',
        paymentDate: '2026-10-04',
        referenceMonth: undefined,
      });

    expect(actual.status).toBe(201);
    expect(actual.body).toMatchObject({
      title: 'Mercado',
      amount: 25,
      category: 'Hogar',
    });
  });

  it('test_s19_same_idempotency_key_and_body_replays_original_expense', async () => {
    const first = await request(app.getHttpServer())
      .post('/api/me/expenses')
      .set(authed())
      .set('Idempotency-Key', 'key-replay')
      .send(createBody);

    expect(first.status).toBe(201);
    const originalId = first.body.id;

    const replay = await request(app.getHttpServer())
      .post('/api/me/expenses')
      .set(authed())
      .set('Idempotency-Key', 'key-replay')
      .send(createBody);

    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(originalId);
    expect(createCount).toBe(1);
    expect(prisma.expenseCreateIdempotency.create).toHaveBeenCalled();
    expect(cache.set).not.toHaveBeenCalled();
    expect(cache.get).not.toHaveBeenCalled();
  });

  it('S19 with-receipt misma clave y mismo archivo hace replay', async () => {
    const first = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .set('Idempotency-Key', 'key-receipt')
      .field('amount', '10')
      .field('categoryName', 'Hogar')
      .attach('file', JPEG, {
        filename: 'r.jpg',
        contentType: 'image/jpeg',
      });
    expect(first.status).toBe(201);

    const replay = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .set('Idempotency-Key', 'key-receipt')
      .field('amount', '10')
      .field('categoryName', 'Hogar')
      .attach('file', JPEG, {
        filename: 'r.jpg',
        contentType: 'image/jpeg',
      });

    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(first.body.id);
    expect(createCount).toBe(1);
  });

  it('test_s20_same_idempotency_key_different_body_returns_409', async () => {
    const first = await request(app.getHttpServer())
      .post('/api/me/expenses')
      .set(authed())
      .set('Idempotency-Key', 'key-mismatch')
      .send(createBody);
    expect(first.status).toBe(201);

    const mismatch = await request(app.getHttpServer())
      .post('/api/me/expenses')
      .set(authed())
      .set('Idempotency-Key', 'key-mismatch')
      .send({ ...createBody, amount: 99, title: 'Otro' });

    expect(mismatch.status).toBe(409);
    expect(mismatch.body.message).toBe(
      'Idempotency-Key reutilizada con un cuerpo distinto al original',
    );
    expect(createCount).toBe(1);
  });

  it('S20 with-receipt misma clave y bytes distintos responde 409', async () => {
    const first = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .set('Idempotency-Key', 'key-bytes')
      .field('amount', '10')
      .field('categoryName', 'Hogar')
      .attach('file', JPEG, {
        filename: 'r.jpg',
        contentType: 'image/jpeg',
      });
    expect(first.status).toBe(201);

    const mismatch = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .set('Idempotency-Key', 'key-bytes')
      .field('amount', '10')
      .field('categoryName', 'Hogar')
      .attach('file', JPEG_OTHER, {
        filename: 'r.jpg',
        contentType: 'image/jpeg',
      });

    expect(mismatch.status).toBe(409);
    expect(createCount).toBe(1);
  });

  it('S19/S20 la misma clave en otro usuario no hace replay cruzado', async () => {
    const first = await request(app.getHttpServer())
      .post('/api/me/expenses')
      .set(authed('u1'))
      .set('Idempotency-Key', 'shared-key')
      .send(createBody);
    expect(first.status).toBe(201);

    const other = await request(app.getHttpServer())
      .post('/api/me/expenses')
      .set(authed('u2'))
      .set('Idempotency-Key', 'shared-key')
      .send(createBody);

    expect(other.status).toBe(201);
    expect(other.body.id).not.toBe(first.body.id);
    expect(createCount).toBe(2);
  });

  it('test_s21_concurrent_same_idempotency_key_creates_one_expense', async () => {
    prisma.expense.create.mockImplementation(async ({ data }) => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      createCount += 1;
      const id = (data.id as string | undefined) ?? `exp-${createCount}`;
      const row = expenseFromData(data, id);
      expenses.set(id, row);
      return row;
    });

    const payload = () =>
      request(app.getHttpServer())
        .post('/api/me/expenses')
        .set(authed())
        .set('Idempotency-Key', 'key-concurrent')
        .send(createBody);

    const [a, b] = await Promise.all([payload(), payload()]);
    const ids = [a.body.id, b.body.id];

    expect(createCount).toBe(1);
    expect(ids[0]).toBeDefined();
    expect(ids[0]).toBe(ids[1]);
    expect([a.status, b.status].every((s) => s === 200 || s === 201)).toBe(
      true,
    );
  });

  it('CORS de main.ts debe permitir Idempotency-Key', () => {
    const main = readFileSync(join(__dirname, '..', 'main.ts'), 'utf8');
    expect(main).toMatch(/Idempotency-Key/);
  });

  it('test_s26_comparison_convert_still_requires_idempotency_key', async () => {
    const prismaCmp = {
      paymentComparison: { findFirst: jest.fn() },
    };
    const service = new PaymentComparisonService(
      prismaCmp as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.convertToExpense('u1', 'cmp-1', undefined, {
        optionId: 'bs',
        title: 'TV',
        categoryName: 'Hogar',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.convertToExpense('u1', 'cmp-1', '  ', {
        optionId: 'bs',
        title: 'TV',
        categoryName: 'Hogar',
      }),
    ).rejects.toMatchObject({
      message: 'Header Idempotency-Key es obligatorio',
    });
  });
});
