import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import * as jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { AuditService } from '../audit/audit.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtStrategy } from '../auth/jwt.strategy';
import { BcvRateService } from '../bcv/bcv-rate.service';
import { ApiKeyGuard } from '../common/guards/api-key.guard';
import { ResendEmailService } from '../email/resend-email.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProfileCollaboratorService } from '../profile-collaborators/profile-collaborator.service';
import { ExpenseComparisonRulesService } from './expense-comparison-rules.service';
import { MeController } from './me.controller';
import { MeService } from './me.service';
import { ExpenseWriteService } from './expense-write.service';
import { IncomeWriteService } from './income-write.service';

const TEST_API_KEY = 'hardening-test-api-key';
const TEST_JWT_SECRET = randomBytes(24).toString('hex');
const USER_ID = 'u1';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
]);
const SPOOF = Buffer.from('esto no es jpeg ni png ni webp');
const GIF = Buffer.from('GIF89a-not-allowed-on-receipt');

function bearer(): string {
  return jwt.sign({ sub: USER_ID, email: 'u@test.com' }, TEST_JWT_SECRET);
}

function expenseRow(data: Record<string, unknown>) {
  return {
    id: 'exp-receipt-1',
    profileId: data.profileId ?? 'p1',
    profile: { name: 'Fam' },
    title: data.title ?? 'Comprobante',
    description: '',
    amount: {
      toString: () => {
        const value = data.amount;
        if (typeof value === 'number' || typeof value === 'string') {
          return String(value);
        }
        if (value && typeof value === 'object' && 'toString' in value) {
          return (value as { toString: () => string }).toString();
        }
        return '10';
      },
    },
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
    receiptImage: data.receiptImage ?? JPEG,
    receiptMime: data.receiptMime ?? null,
  };
}

describe('POST /api/me/expenses/with-receipt magic bytes (S7–S8, S28)', () => {
  let app: INestApplication;
  const prisma = {
    userPreference: { findUnique: jest.fn() },
    profile: { findFirst: jest.fn() },
    category: { upsert: jest.fn(), findFirst: jest.fn() },
    expense: { create: jest.fn(), findFirst: jest.fn() },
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
    jest.clearAllMocks();
    prisma.userPreference.findUnique.mockResolvedValue({
      budgetCycleMode: 'calendar_month',
      budgetCutoffDay: 1,
    });
    prisma.profile.findFirst.mockResolvedValue({ id: 'p1' });
    prisma.category.upsert.mockResolvedValue({ id: 'c1', name: 'Hogar' });
    prisma.expense.create.mockImplementation(({ data }) =>
      Promise.resolve(expenseRow(data)),
    );
  });

  function authed() {
    return {
      Authorization: `Bearer ${bearer()}`,
      'X-API-KEY': TEST_API_KEY,
    };
  }

  it('test_s7_with_receipt_rejects_spoofed_mimetype_and_accepts_magic_bytes', async () => {
    const jpegOk = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .field('amount', '10')
      .field('amountCurrency', 'USD')
      .field('categoryName', 'Hogar')
      .attach('file', JPEG, {
        filename: 'recibo.jpg',
        contentType: 'image/jpeg',
      });

    expect(jpegOk.status).toBe(201);
    expect(prisma.expense.create).toHaveBeenCalled();

    prisma.expense.create.mockClear();

    const spoofed = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .field('amount', '10')
      .field('categoryName', 'Hogar')
      .attach('file', SPOOF, {
        filename: 'recibo.jpg',
        contentType: 'image/jpeg',
      });

    expect(spoofed.status).toBe(400);
    expect(spoofed.body.message).toBe('Solo se aceptan JPG, PNG o WebP');
    expect(prisma.expense.create).not.toHaveBeenCalled();
  });

  it('S7 PNG real con mimetype de cliente distinto se acepta por magic bytes', async () => {
    const pngWrongMime = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .field('amount', '10')
      .field('categoryName', 'Hogar')
      .attach('file', PNG, {
        filename: 'recibo.bin',
        contentType: 'application/octet-stream',
      });

    expect(pngWrongMime.status).toBe(201);
    expect(prisma.expense.create).toHaveBeenCalled();
  });

  it('S7 sin archivo responde Se requiere imagen', async () => {
    const missing = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .field('amount', '10')
      .field('categoryName', 'Hogar');

    expect(missing.status).toBe(400);
    expect(missing.body.message).toBe('Se requiere imagen');
  });

  it('S7 GIF sigue rechazado en with-receipt', async () => {
    const gif = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .field('amount', '10')
      .field('categoryName', 'Hogar')
      .attach('file', GIF, {
        filename: 'recibo.gif',
        contentType: 'image/gif',
      });

    expect(gif.status).toBe(400);
    expect(prisma.expense.create).not.toHaveBeenCalled();
  });

  it('S7 buffer vacío o PNG truncado responde 400', async () => {
    const empty = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .field('amount', '10')
      .field('categoryName', 'Hogar')
      .attach('file', Buffer.alloc(0), {
        filename: 'recibo.jpg',
        contentType: 'image/jpeg',
      });
    expect(empty.status).toBe(400);

    const truncated = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .field('amount', '10')
      .field('categoryName', 'Hogar')
      .attach('file', Buffer.from([0x89, 0x50, 0x4e]), {
        filename: 'recibo.png',
        contentType: 'image/png',
      });
    expect(truncated.status).toBe(400);
  });

  it('test_s8_with_receipt_stores_detected_receipt_mime', async () => {
    const jpeg = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .field('amount', '10')
      .field('categoryName', 'Hogar')
      .attach('file', JPEG, {
        filename: 'recibo.jpg',
        contentType: 'image/jpeg',
      });
    expect(jpeg.status).toBe(201);
    expect(prisma.expense.create.mock.calls[0][0].data.receiptMime).toBe(
      'image/jpeg',
    );

    prisma.expense.create.mockClear();

    const pngAsJpeg = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .field('amount', '10')
      .field('categoryName', 'Hogar')
      .attach('file', PNG, {
        filename: 'recibo.jpg',
        contentType: 'image/jpeg',
      });

    expect(pngAsJpeg.status).toBe(201);
    expect(prisma.expense.create.mock.calls[0][0].data.receiptMime).toBe(
      'image/png',
    );
  });

  it('test_s28_with_receipt_form_fields_and_5mb_limit_unchanged', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .field('amount', '12.5')
      .field('amountCurrency', 'USD')
      .field('categoryName', 'Hogar')
      .field('title', 'Factura luz')
      .field('paymentDate', '2026-10-04')
      .attach('file', JPEG, {
        filename: 'recibo.jpg',
        contentType: 'image/jpeg',
      });

    expect(created.status).toBe(201);
    const data = prisma.expense.create.mock.calls[0][0].data;
    expect(data.title).toBe('Factura luz');
    expect(data.paymentDate).toEqual(new Date('2026-10-04T12:00:00.000Z'));

    prisma.expense.create.mockClear();
    const tooBig = Buffer.alloc(5 * 1024 * 1024 + 1, 0xff);
    tooBig[0] = 0xff;
    tooBig[1] = 0xd8;
    tooBig[2] = 0xff;
    const oversize = await request(app.getHttpServer())
      .post('/api/me/expenses/with-receipt')
      .set(authed())
      .field('amount', '10')
      .field('categoryName', 'Hogar')
      .attach('file', tooBig, {
        filename: 'recibo.jpg',
        contentType: 'image/jpeg',
      });

    expect(oversize.status).toBeGreaterThanOrEqual(400);
    expect(prisma.expense.create).not.toHaveBeenCalled();
  });
});
