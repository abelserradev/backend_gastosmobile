import { ConfigService } from '@nestjs/config';
import { ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { BcvRateService } from '../bcv/bcv-rate.service';
import { ResendEmailService } from '../email/resend-email.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProfileCollaboratorService } from '../profile-collaborators/profile-collaborator.service';
import { ExpenseComparisonRulesService } from './expense-comparison-rules.service';
import { ExpenseWriteService } from './expense-write.service';
import { IncomeWriteService } from './income-write.service';

jest.mock('../common/utils/caracas-date', () => {
  const actual = jest.requireActual('../common/utils/caracas-date');
  return {
    ...actual,
    formatYmdInCaracas: () => '2026-10-21',
  };
});

const dec = (v: string) => ({ toString: () => v });
const USER = { userId: 'u1', email: 'u@test.com' };

const expenseRow = {
  id: 'e1',
  profileId: 'p1',
  profile: { name: 'Fam' },
  title: 'Nevera',
  description: '',
  amount: dec('80.00'),
  isPaid: false,
  referenceMonth: new Date('2026-10-06T12:00:00.000Z'),
  paymentDate: new Date('2026-10-04T12:00:00.000Z'),
  bcvRateApplied: dec('40'),
  bcvRateDate: new Date('2026-10-04T12:00:00.000Z'),
  paidByDisplayName: null,
  paidAt: null,
  paidByMemberId: null,
  category: { name: 'Hogar' },
  receiptImage: null,
  valuationBasis: 'BCV',
};

const incomeRow = {
  id: 'i1',
  title: 'Sueldo',
  description: '',
  amount: dec('100.00'),
  referenceMonth: new Date('2026-10-01T12:00:00.000Z'),
  receivedDate: new Date('2026-10-04T12:00:00.000Z'),
  bcvRateApplied: dec('40'),
  bcvRateDate: new Date('2026-10-04T12:00:00.000Z'),
  source: { name: 'Salario' },
};

describe('Write services — edición y alta de montos (S10–S14)', () => {
  let expenses: ExpenseWriteService;
  let incomes: IncomeWriteService;
  const prisma = {
    userPreference: { findUnique: jest.fn() },
    profile: { findFirst: jest.fn() },
    category: { upsert: jest.fn(), findFirst: jest.fn() },
    expense: { findFirst: jest.fn(), update: jest.fn(), create: jest.fn() },
    incomeSource: { count: jest.fn(), findFirst: jest.fn() },
    incomeEntry: { findFirst: jest.fn(), update: jest.fn(), create: jest.fn() },
  };
  const bcv = { getVesPerUsdForCalendarDay: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ExpenseWriteService,
        IncomeWriteService,
        ExpenseComparisonRulesService,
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
        {
          provide: ConfigService,
          useValue: { get: jest.fn((_k: string, d?: unknown) => d ?? 'false') },
        },
      ],
    }).compile();
    expenses = module.get(ExpenseWriteService);
    incomes = module.get(IncomeWriteService);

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
    bcv.getVesPerUsdForCalendarDay.mockImplementation((ymd: string) =>
      Promise.resolve({
        vesPerUsd: dec(ymd === '2026-10-04' ? '40' : '80'),
        rateDate: new Date(`${ymd}T12:00:00.000Z`),
      }),
    );
    prisma.expense.update.mockImplementation(({ data }) =>
      Promise.resolve({ ...expenseRow, ...data }),
    );
    prisma.incomeEntry.update.mockImplementation(({ data }) =>
      Promise.resolve({ ...incomeRow, ...data }),
    );
    prisma.expense.create.mockImplementation(({ data }) =>
      Promise.resolve({
        ...expenseRow,
        ...data,
        amount: dec(String(data.amount)),
        bcvRateApplied: data.bcvRateApplied,
      }),
    );
    prisma.incomeEntry.create.mockImplementation(({ data }) =>
      Promise.resolve({
        ...incomeRow,
        ...data,
        amount: dec(String(data.amount)),
        bcvRateApplied: data.bcvRateApplied,
      }),
    );
  });

  it('test_s11_expense_amount_edit_uses_payment_date_bcv_day', async () => {
    prisma.expense.findFirst.mockResolvedValue(expenseRow);

    await expenses.updateExpenseFields(USER, 'e1', {
      amount: 80,
      amountCurrency: 'BS',
    });

    expect(bcv.getVesPerUsdForCalendarDay).toHaveBeenCalledWith('2026-10-04');
    expect(bcv.getVesPerUsdForCalendarDay).not.toHaveBeenCalledWith(
      '2026-10-21',
    );
    const updateArgs = prisma.expense.update.mock.calls[0][0];
    expect(Number(updateArgs.data.amount.toString())).toBe(2);
    expect(updateArgs.data.bcvRateDate).toEqual(
      new Date('2026-10-04T12:00:00.000Z'),
    );
  });

  it('S11 paymentDate null usa hoy Caracas', async () => {
    prisma.expense.findFirst.mockResolvedValue({
      ...expenseRow,
      paymentDate: null,
    });

    await expenses.updateExpenseFields(USER, 'e1', {
      amount: 10,
      amountCurrency: 'USD',
    });

    expect(bcv.getVesPerUsdForCalendarDay).toHaveBeenCalledWith('2026-10-21');
  });

  it('S11 edición solo de título no consulta BCV', async () => {
    prisma.expense.findFirst.mockResolvedValue(expenseRow);

    await expenses.updateExpenseFields(USER, 'e1', { title: 'Nevera cocina' });

    expect(bcv.getVesPerUsdForCalendarDay).not.toHaveBeenCalled();
  });

  it('test_s12_income_amount_edit_uses_received_date_bcv_day', async () => {
    prisma.incomeEntry.findFirst.mockResolvedValue(incomeRow);

    await incomes.updateIncomeFields(USER, 'i1', {
      amount: 80,
      amountCurrency: 'BS',
    });

    expect(bcv.getVesPerUsdForCalendarDay).toHaveBeenCalledWith('2026-10-04');
    expect(bcv.getVesPerUsdForCalendarDay).not.toHaveBeenCalledWith(
      '2026-10-21',
    );
  });

  it('test_s13_create_expense_and_income_still_use_movement_dates', async () => {
    await expenses.createExpense(USER, {
      title: 'Deuda',
      amount: 10,
      categoryName: 'Hogar',
      paymentDate: '2026-10-04',
    });
    expect(bcv.getVesPerUsdForCalendarDay).toHaveBeenCalledWith('2026-10-04');

    bcv.getVesPerUsdForCalendarDay.mockClear();

    await incomes.createIncome(USER, {
      title: 'Sueldo',
      amount: 20,
      sourceName: 'Salario',
      receivedDate: '2026-10-04',
    });
    expect(bcv.getVesPerUsdForCalendarDay).toHaveBeenCalledWith('2026-10-04');
  });

  it('test_s10 persistencia de conversión Bs queda en escala Decimal(14,2)', async () => {
    await expenses.createExpense(USER, {
      title: 'Redondeo',
      amount: 122.5,
      amountCurrency: 'BS',
      categoryName: 'Hogar',
      paymentDate: '2026-10-04',
    });

    const created = prisma.expense.create.mock.calls[0][0].data;
    expect(Number(created.amount.toString())).toBe(3.06);
    expect(Number(created.amount.toString()).toFixed(2)).toBe('3.06');
  });

  it('test_s14_sell_rate_amount_edit_still_returns_409', async () => {
    prisma.expense.findFirst.mockResolvedValue({
      ...expenseRow,
      valuationBasis: 'SELL_RATE',
    });

    await expect(
      expenses.updateExpenseFields(USER, 'e1', { amount: 500 }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      expenses.updateExpenseFields(USER, 'e1', { amount: 500 }),
    ).rejects.toMatchObject({
      message:
        'Este gasto viene de una comparación de pago; para cambiar el monto elimínalo y compara de nuevo',
    });
    expect(bcv.getVesPerUsdForCalendarDay).not.toHaveBeenCalled();
    expect(prisma.expense.update).not.toHaveBeenCalled();
  });
});
