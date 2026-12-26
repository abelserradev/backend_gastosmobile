import { BadRequestException } from '@nestjs/common';
import {
  getBudgetCyclePrefForUser,
  resolveCategoryId,
  resolveMovementReferenceMonthYmd,
  resolveProfileId,
} from './me-lookup.util';

const resolveRegistration = jest.fn();

jest.mock('../common/utils/active-budget-context.util', () => {
  const actual = jest.requireActual(
    '../common/utils/active-budget-context.util',
  );
  return {
    ...actual,
    resolveExpenseReferenceMonthForRegistration: (...args: unknown[]): string =>
      resolveRegistration(...args) as string,
  };
});

describe('me-lookup.util', () => {
  const prisma = {
    category: { findFirst: jest.fn(), upsert: jest.fn() },
    profile: { findFirst: jest.fn() },
    userPreference: { findUnique: jest.fn() },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    resolveRegistration.mockReturnValue('2026-10-01');
  });

  it('resuelve categoría por id y rechaza un id ajeno', async () => {
    prisma.category.findFirst.mockResolvedValueOnce({ id: 'c1' });
    await expect(
      resolveCategoryId(prisma as never, 'u1', { id: 'c1' }),
    ).resolves.toBe('c1');

    prisma.category.findFirst.mockResolvedValueOnce(null);
    await expect(
      resolveCategoryId(prisma as never, 'u1', { id: 'missing' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('exige nombre cuando no hay id y hace upsert por nombre', async () => {
    await expect(
      resolveCategoryId(prisma as never, 'u1', { name: '   ' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.category.upsert.mockResolvedValue({ id: 'c2' });
    await expect(
      resolveCategoryId(prisma as never, 'u1', { name: ' Hogar ' }),
    ).resolves.toBe('c2');
  });

  it('resuelve perfil explícito, el primero o falla si no hay', async () => {
    prisma.profile.findFirst.mockResolvedValueOnce({ id: 'p9' });
    await expect(resolveProfileId(prisma as never, 'u1', 'p9')).resolves.toBe(
      'p9',
    );

    prisma.profile.findFirst.mockResolvedValueOnce(null);
    await expect(
      resolveProfileId(prisma as never, 'u1', 'nope'),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.profile.findFirst.mockResolvedValueOnce({ id: 'p1' });
    await expect(
      resolveProfileId(prisma as never, 'u1', undefined),
    ).resolves.toBe('p1');

    prisma.profile.findFirst.mockResolvedValueOnce(null);
    await expect(
      resolveProfileId(prisma as never, 'u1', undefined),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lee preferencias de ciclo y traduce el desfase de mes', async () => {
    prisma.userPreference.findUnique.mockResolvedValue({
      budgetCycleMode: 'calendar_month',
      budgetCutoffDay: 1,
    });
    await expect(
      getBudgetCyclePrefForUser(prisma as never, 'u1'),
    ).resolves.toEqual({
      budgetCycleMode: 'calendar_month',
      budgetCutoffDay: 1,
    });

    const { ReferenceMonthMismatchError } = jest.requireActual(
      '../common/utils/active-budget-context.util',
    );
    resolveRegistration.mockImplementation(() => {
      throw new ReferenceMonthMismatchError('2026-10-01', '2026-09-01');
    });
    expect(() => resolveMovementReferenceMonthYmd(null, '2026-09-01')).toThrow(
      BadRequestException,
    );

    resolveRegistration.mockImplementation(() => {
      throw new Error('reloj roto');
    });
    expect(() => resolveMovementReferenceMonthYmd(null)).toThrow('reloj roto');
  });
});
