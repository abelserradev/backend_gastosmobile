import { BadRequestException } from '@nestjs/common';
import { formatYmdInCaracas } from '../common/utils/caracas-date';
import {
  ReferenceMonthMismatchError,
  resolveExpenseReferenceMonthForRegistration,
} from '../common/utils/active-budget-context.util';
import type { PrismaService } from '../prisma/prisma.service';
import {
  preferenceReadDb,
  type PreferenceCutoffFields,
} from '../prisma/prisma-user-preference.accessor';

/** Categoría por UUID o find-or-create por nombre; mismo criterio que el alta manual. */
export async function resolveCategoryId(
  prisma: PrismaService,
  userId: string,
  opts: { id?: string; name?: string },
): Promise<string> {
  if (opts.id) {
    const cat = await prisma.category.findFirst({
      where: { id: opts.id, userId },
    });
    if (!cat) throw new BadRequestException('Categoría inválida');
    return cat.id;
  }
  const name = opts.name?.trim();
  if (!name) {
    throw new BadRequestException('Indica categoría por id o nombre');
  }
  const row = await prisma.category.upsert({
    where: { userId_name: { userId, name } },
    create: { userId, name },
    update: {},
  });
  return row.id;
}

export async function resolveProfileId(
  prisma: PrismaService,
  userId: string,
  profileId: string | undefined,
): Promise<string> {
  if (profileId) {
    const p = await prisma.profile.findFirst({
      where: { id: profileId, userId },
    });
    if (!p) {
      throw new BadRequestException('Perfil inválido');
    }
    return p.id;
  }
  const first = await prisma.profile.findFirst({
    where: { userId },
    orderBy: { createdAt: 'asc' },
  });
  if (!first) {
    throw new BadRequestException(
      'Crea al menos un perfil antes de registrar gastos',
    );
  }
  return first.id;
}

export async function getBudgetCyclePrefForUser(
  prisma: PrismaService,
  userId: string,
): Promise<PreferenceCutoffFields | null> {
  return preferenceReadDb(prisma).findUnique({
    where: { userId },
    select: { budgetCycleMode: true, budgetCutoffDay: true },
  });
}

/** REQ-REG-001/003: periodo al registrar; rechaza referenceMonth ajeno al activo. */
export function resolveMovementReferenceMonthYmd(
  pref: PreferenceCutoffFields | null,
  clientReferenceMonth?: string,
): string {
  const registrationYmd = formatYmdInCaracas();
  try {
    return resolveExpenseReferenceMonthForRegistration(
      pref,
      registrationYmd,
      clientReferenceMonth,
    );
  } catch (err) {
    if (err instanceof ReferenceMonthMismatchError) {
      throw new BadRequestException(err.message);
    }
    throw err;
  }
}
