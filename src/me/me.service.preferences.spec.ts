import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { BcvRateService } from '../bcv/bcv-rate.service';
import { ResendEmailService } from '../email/resend-email.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProfileCollaboratorService } from '../profile-collaborators/profile-collaborator.service';
import { ExpenseComparisonRulesService } from './expense-comparison-rules.service';
import { MeService } from './me.service';

const user = { userId: 'user-1', email: 'a@example.com' };

function dec(value: string) {
  return { toString: () => value };
}

function prefRow(over: Record<string, unknown> = {}) {
  return {
    id: 'pref-1',
    userId: 'user-1',
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    defaultCurrency: 'USD',
    incomeMode: 'USD',
    monthlyIncome: dec('1500'),
    monthlyIncomeUsd: null,
    incomeFixedBs: null,
    incomeRegisteredBcvRateId: null,
    incomeRegisteredBcvRate: null,
    incomeReferenceMonth: new Date('2026-12-01T00:00:00.000Z'),
    carryoverUsd: dec('0'),
    budgetCycleMode: 'calendar_month',
    budgetCutoffDay: 1,
    ...over,
  };
}

describe('MeService — ingreso USD, BS y parte y parte', () => {
  let service: MeService;
  let prisma: {
    userPreference: { findUnique: jest.Mock; upsert: jest.Mock };
    bcVOfficialRate: { findUnique: jest.Mock };
  };
  let bcv: {
    getVesPerUsdForCalendarDay: jest.Mock;
    getLatestVesPerUsdPreferToday: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      userPreference: {
        findUnique: jest.fn(),
        upsert: jest.fn().mockResolvedValue({}),
      },
      bcVOfficialRate: { findUnique: jest.fn() },
    };
    bcv = {
      getVesPerUsdForCalendarDay: jest.fn().mockResolvedValue({
        vesPerUsd: dec('40'),
        rateDate: new Date('2026-12-27T00:00:00.000Z'),
      }),
      getLatestVesPerUsdPreferToday: jest.fn().mockResolvedValue({
        vesPerUsd: dec('50'),
        rateDate: new Date('2026-12-27T00:00:00.000Z'),
        usedFallback: false,
      }),
    };

    const module = await Test.createTestingModule({
      providers: [
        MeService,
        ExpenseComparisonRulesService,
        { provide: PrismaService, useValue: prisma },
        { provide: BcvRateService, useValue: bcv },
        { provide: ResendEmailService, useValue: {} },
        {
          provide: ProfileCollaboratorService,
          useValue: { listProfilesForUser: jest.fn() },
        },
        {
          provide: AuditService,
          useValue: { logBackend: jest.fn(), recordDomainEvent: jest.fn() },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn((_k: string, d?: unknown) => d ?? 'false') },
        },
      ],
    }).compile();

    service = module.get(MeService);
  });

  it('S7: un PUT sin incomeMode y en USD conserva el monto guardado', async () => {
    prisma.userPreference.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(prefRow());

    const saved = await service.updatePreferences(user, {
      defaultCurrency: 'USD',
      monthlyIncome: 1500,
    });

    expect(prisma.userPreference.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          incomeMode: 'USD',
          monthlyIncome: 1500,
          incomeFixedBs: null,
          defaultCurrency: 'USD',
        }),
      }),
    );
    expect(saved.incomeMode).toBe('USD');
    expect(saved.monthlyIncome).toBe(1500);
    expect(saved.monthlyIncomeUsd).toBeNull();
  });

  it('S3: parte y parte guarda ambas porciones y revalúa solo los bolívares', async () => {
    const rate = {
      id: 'rate-1',
      rateDate: new Date('2026-12-20T00:00:00.000Z'),
      vesPerUsd: dec('40'),
      fetchedAt: new Date('2026-12-20T00:00:00.000Z'),
    };
    prisma.bcVOfficialRate.findUnique.mockResolvedValue(rate);
    prisma.userPreference.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        prefRow({
          defaultCurrency: 'BS',
          incomeMode: 'MIXED',
          monthlyIncome: dec('600'),
          monthlyIncomeUsd: dec('400'),
          incomeFixedBs: dec('8000'),
          incomeRegisteredBcvRateId: 'rate-1',
          incomeRegisteredBcvRate: rate,
        }),
      );

    const saved = await service.updatePreferences(user, {
      defaultCurrency: 'BS',
      incomeMode: 'MIXED',
      monthlyIncome: 400,
      monthlyIncomeBs: 8000,
    });

    expect(prisma.userPreference.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          incomeMode: 'MIXED',
          defaultCurrency: 'BS',
          monthlyIncomeUsd: 400,
          incomeFixedBs: 8000,
          monthlyIncome: 600,
        }),
      }),
    );
    expect(saved.incomeMode).toBe('MIXED');
    expect(saved.defaultCurrency).toBe('BS');
    expect(saved.monthlyIncomeUsd).toBe(400);
    expect(saved.incomeFixedBs).toBe(8000);
    // 400 USD fijos + 8000 Bs / 50 = 560
    expect(saved.monthlyIncome).toBe(560);
    expect(saved.effectiveMonthlyIncomeUsd).toBe(560);
  });

  it('S4: parte y parte rechaza un monto en cero', async () => {
    prisma.userPreference.findUnique.mockResolvedValue(null);

    await expect(
      service.updatePreferences(user, {
        defaultCurrency: 'USD',
        incomeMode: 'MIXED',
        monthlyIncome: 400,
        monthlyIncomeBs: 0,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.userPreference.upsert).not.toHaveBeenCalled();
  });

  it('S7: una fila BS sin incomeMode se lee como BS y no cambia el nominal', async () => {
    const mapped = await (
      service as unknown as {
        mapPreferencesToResponse: (pref: unknown) => Promise<{
          incomeMode: string;
          incomeFixedBs: number | null;
          monthlyIncome: number;
        } | null>;
      }
    ).mapPreferencesToResponse(
      prefRow({
        defaultCurrency: 'BS',
        incomeMode: undefined,
        monthlyIncome: dec('200'),
        incomeFixedBs: dec('8000'),
        incomeRegisteredBcvRate: {
          id: 'rate-1',
          rateDate: new Date('2026-12-20T00:00:00.000Z'),
          vesPerUsd: dec('40'),
          fetchedAt: new Date('2026-12-20T00:00:00.000Z'),
        },
      }),
    );

    expect(mapped?.incomeMode).toBe('BS');
    expect(mapped?.incomeFixedBs).toBe(8000);
    expect(mapped?.monthlyIncome).toBe(160);
  });
});
