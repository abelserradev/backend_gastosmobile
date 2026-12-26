import { BadRequestException } from '@nestjs/common';
import {
  ensureDefaultIncomeSources,
  findIncomeSourceOrThrow,
} from './income-source-lookup.util';
import { DEFAULT_INCOME_SOURCES_NAMES } from './income-source.default';

describe('income-source-lookup.util', () => {
  const prisma = {
    incomeSource: {
      count: jest.fn(),
      createMany: jest.fn(),
      findFirst: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.incomeSource.count.mockResolvedValue(1);
  });

  it('siembra fuentes por defecto solo cuando el usuario no tiene', async () => {
    prisma.incomeSource.count.mockResolvedValueOnce(0);
    await ensureDefaultIncomeSources(prisma as never, 'u1');
    expect(prisma.incomeSource.createMany).toHaveBeenCalledWith({
      data: DEFAULT_INCOME_SOURCES_NAMES.map((name) => ({
        userId: 'u1',
        name,
      })),
      skipDuplicates: true,
    });

    prisma.incomeSource.count.mockResolvedValueOnce(2);
    await ensureDefaultIncomeSources(prisma as never, 'u1');
    expect(prisma.incomeSource.createMany).toHaveBeenCalledTimes(1);
  });

  it('busca por id y rechaza una fuente ajena', async () => {
    prisma.incomeSource.findFirst.mockResolvedValueOnce({ id: 's1' });
    await expect(
      findIncomeSourceOrThrow(prisma as never, 'u1', { id: 's1' }),
    ).resolves.toBe('s1');

    prisma.incomeSource.findFirst.mockResolvedValueOnce(null);
    await expect(
      findIncomeSourceOrThrow(prisma as never, 'u1', { id: 'missing' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('exige nombre y falla si la fuente no existe', async () => {
    await expect(
      findIncomeSourceOrThrow(prisma as never, 'u1', {}),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.incomeSource.findFirst.mockResolvedValueOnce(null);
    await expect(
      findIncomeSourceOrThrow(prisma as never, 'u1', { name: 'Bono' }),
    ).rejects.toThrow('No existe la fuente "Bono"');

    prisma.incomeSource.findFirst.mockResolvedValueOnce({ id: 's2' });
    await expect(
      findIncomeSourceOrThrow(prisma as never, 'u1', { name: ' Salario ' }),
    ).resolves.toBe('s2');
  });
});
