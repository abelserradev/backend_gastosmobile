import { BadRequestException } from '@nestjs/common';
import { incomeDb } from '../prisma/prisma-income.accessor';
import type { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_INCOME_SOURCES_NAMES } from './income-source.default';

export async function ensureDefaultIncomeSources(
  prisma: PrismaService,
  userId: string,
): Promise<void> {
  const db = incomeDb(prisma);
  const count = await db.incomeSource.count({ where: { userId } });
  if (count > 0) return;

  await db.incomeSource.createMany({
    data: DEFAULT_INCOME_SOURCES_NAMES.map((name) => ({ userId, name })),
    skipDuplicates: true,
  });
}

export async function findIncomeSourceOrThrow(
  prisma: PrismaService,
  userId: string,
  opts: { id?: string; name?: string },
): Promise<string> {
  await ensureDefaultIncomeSources(prisma, userId);
  const db = incomeDb(prisma);
  if (opts.id) {
    const row = await db.incomeSource.findFirst({
      where: { id: opts.id, userId },
    });
    if (!row) throw new BadRequestException('Fuente de ingreso inválida');
    return row.id;
  }
  const name = opts.name?.trim();
  if (!name) {
    throw new BadRequestException('Indica fuente por id o nombre');
  }
  const row = await db.incomeSource.findFirst({
    where: { userId, name },
  });
  if (!row) {
    throw new BadRequestException(`No existe la fuente "${name}"`);
  }
  return row.id;
}
