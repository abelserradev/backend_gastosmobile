import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { BcvRateService } from '../bcv/bcv-rate.service';
import { PrismaService } from '../prisma/prisma.service';
import { ExpenseComparisonRulesService } from './expense-comparison-rules.service';
import { hashExpenseCreateBody } from './expense-create-idempotency.util';
import { ExpenseWriteService } from './expense-write.service';
import { IncomeWriteService } from './income-write.service';

const USER = { userId: 'u1', email: 'u@test.com' };
const dec = (v: string) => ({ toString: () => v });

const expenseRow = {
  id: 'e1',
  profileId: 'p1',
  profile: { name: 'Fam' },
  title: 'Cafe',
  description: '',
  amount: dec('2.00'),
  isPaid: false,
  referenceMonth: new Date('2026-10-01T12:00:00.000Z'),
  paymentDate: new Date('2026-10-21T12:00:00.000Z'),
  bcvRateApplied: dec('40'),
  bcvRateDate: new Date('2026-10-21T12:00:00.000Z'),
  paidByDisplayName: null,
  paidAt: null,
  paidByMemberId: null,
  category: { name: 'Hogar' },
  receiptImage: null,
  valuationBasis: 'BCV',
};

describe('Write services — ramas de error e idempotencia', () => {
  let expenses: ExpenseWriteService;
  let incomes: IncomeWriteService;
  const prisma = {
    userPreference: { findUnique: jest.fn() },
    profile: { findFirst: jest.fn() },
    category: { upsert: jest.fn(), findFirst: jest.fn() },
    expense: { findFirst: jest.fn(), update: jest.fn(), create: jest.fn() },
    expenseCreateIdempotency: { findUnique: jest.fn(), create: jest.fn() },
    incomeSource: {
      count: jest.fn(),
      findFirst: jest.fn(),
      createMany: jest.fn(),
    },
    incomeEntry: { findFirst: jest.fn(), update: jest.fn(), create: jest.fn() },
    $transaction: jest.fn(),
  };
  const bcv = { getVesPerUsdForCalendarDay: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        ExpenseWriteService,
        IncomeWriteService,
        ExpenseComparisonRulesService,
        { provide: PrismaService, useValue: prisma },
        { provide: BcvRateService, useValue: bcv },
        {
          provide: AuditService,
          useValue: {
            recordDomainEvent: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn((_k: string, d?: unknown) => d ?? 'false') },
        },
      ],
    }).compile();
    expenses = moduleRef.get(ExpenseWriteService);
    incomes = moduleRef.get(IncomeWriteService);

    prisma.userPreference.findUnique.mockResolvedValue({
      budgetCycleMode: 'calendar_month',
      budgetCutoffDay: 1,
    });
    prisma.profile.findFirst.mockResolvedValue({ id: 'p1' });
    prisma.category.upsert.mockResolvedValue({ id: 'c1', name: 'Hogar' });
    prisma.incomeSource.count.mockResolvedValue(1);
    prisma.incomeSource.findFirst.mockResolvedValue({
      id: 's1',
      name: 'Salario',
    });
    bcv.getVesPerUsdForCalendarDay.mockResolvedValue({
      vesPerUsd: dec('40'),
      rateDate: new Date('2026-10-21T12:00:00.000Z'),
    });
    prisma.$transaction.mockImplementation(
      (fn: (tx: typeof prisma) => unknown) => Promise.resolve(fn(prisma)),
    );
  });

  it('rechaza edición de gasto inexistente o sin campos', async () => {
    prisma.expense.findFirst.mockResolvedValue(null);
    await expect(
      expenses.updateExpenseFields(USER, 'missing', { title: 'X' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.expense.findFirst.mockResolvedValue(expenseRow);
    await expect(
      expenses.updateExpenseFields(USER, 'e1', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza comprobante que no es JPG, PNG ni WebP', async () => {
    await expect(
      expenses.createExpenseWithReceipt(
        USER,
        { amount: 4, categoryName: 'Hogar' },
        Buffer.from('GIF89a-not-a-receipt'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejuega el alta si el unique de idempotencia choca', async () => {
    const dto = {
      title: 'Cafe',
      amount: 2,
      categoryName: 'Hogar',
    };
    const requestHash = hashExpenseCreateBody({
      title: dto.title,
      description: undefined,
      amount: dto.amount,
      amountCurrency: undefined,
      categoryId: undefined,
      categoryName: dto.categoryName,
      paymentDate: undefined,
      profileId: undefined,
      referenceMonth: undefined,
    });
    prisma.expenseCreateIdempotency.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ requestHash, expenseId: 'e1' });
    prisma.$transaction.mockRejectedValue({ code: 'P2002' });
    prisma.expense.findFirst.mockResolvedValue(expenseRow);

    const actual = await expenses.createExpense(USER, dto, 'retry-key');
    expect(actual.replayed).toBe(true);
    expect(actual.expense.id).toBe('e1');
  });

  it('propaga un fallo que no es choque de unicidad', async () => {
    prisma.expenseCreateIdempotency.findUnique.mockResolvedValue(null);
    prisma.$transaction.mockRejectedValue(new Error('db caída'));
    await expect(
      expenses.createExpense(
        USER,
        { title: 'Cafe', amount: 2, categoryName: 'Hogar' },
        'retry-key',
      ),
    ).rejects.toThrow('db caída');
  });

  it('si el claim desaparece durante el replay, responde no encontrado', async () => {
    const dto = { title: 'Cafe', amount: 2, categoryName: 'Hogar' };
    const requestHash = hashExpenseCreateBody({
      title: dto.title,
      description: undefined,
      amount: dto.amount,
      amountCurrency: undefined,
      categoryId: undefined,
      categoryName: dto.categoryName,
      paymentDate: undefined,
      profileId: undefined,
      referenceMonth: undefined,
    });
    prisma.expenseCreateIdempotency.findUnique
      .mockResolvedValueOnce({ requestHash, expenseId: 'gone' })
      .mockResolvedValue(null);

    await expect(
      expenses.createExpense(USER, dto, 'retry-key'),
    ).rejects.toBeInstanceOf(NotFoundException);
  }, 10000);

  it('si el replay nunca encuentra el gasto, responde no encontrado', async () => {
    const dto = { title: 'Cafe', amount: 2, categoryName: 'Hogar' };
    const requestHash = hashExpenseCreateBody({
      title: dto.title,
      description: undefined,
      amount: dto.amount,
      amountCurrency: undefined,
      categoryId: undefined,
      categoryName: dto.categoryName,
      paymentDate: undefined,
      profileId: undefined,
      referenceMonth: undefined,
    });
    prisma.expenseCreateIdempotency.findUnique.mockResolvedValue({
      requestHash,
      expenseId: 'gone',
    });
    prisma.expense.findFirst.mockResolvedValue(null);

    await expect(
      expenses.createExpense(USER, dto, 'retry-key'),
    ).rejects.toBeInstanceOf(NotFoundException);
  }, 10000);

  it('rechaza edición de ingreso inexistente, sin campos o cambia la fuente', async () => {
    prisma.incomeEntry.findFirst.mockResolvedValueOnce(null);
    await expect(
      incomes.updateIncomeFields(USER, 'missing', { title: 'X' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    prisma.incomeEntry.findFirst.mockResolvedValue({
      id: 'i1',
      title: 'Sueldo',
      description: '',
      amount: dec('10'),
      referenceMonth: new Date('2026-10-01T12:00:00.000Z'),
      receivedDate: new Date('2026-10-21T12:00:00.000Z'),
      bcvRateApplied: dec('40'),
      bcvRateDate: new Date('2026-10-21T12:00:00.000Z'),
      source: { name: 'Salario' },
    });
    await expect(
      incomes.updateIncomeFields(USER, 'i1', {}),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.incomeEntry.update.mockResolvedValue({
      id: 'i1',
      title: 'Sueldo',
      description: '',
      amount: dec('10'),
      referenceMonth: new Date('2026-10-01T12:00:00.000Z'),
      receivedDate: new Date('2026-10-21T12:00:00.000Z'),
      bcvRateApplied: dec('40'),
      bcvRateDate: new Date('2026-10-21T12:00:00.000Z'),
      source: { name: 'Freelance' },
    });
    prisma.incomeSource.findFirst.mockResolvedValue({
      id: 's2',
      name: 'Freelance',
    });
    await incomes.updateIncomeFields(USER, 'i1', { sourceName: 'Freelance' });
    expect(prisma.incomeEntry.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          source: { connect: { id: 's2' } },
        }),
      }),
    );
  });
});
