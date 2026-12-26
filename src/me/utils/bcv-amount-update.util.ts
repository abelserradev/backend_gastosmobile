import { Prisma } from '@prisma/client';
import {
  resolveAmountUsd,
  toStoredUsdAmount,
} from '../../common/utils/amount-currency.util';
import { formatYmdInCaracas } from '../../common/utils/caracas-date';
import type { BcvRateService } from '../../bcv/bcv-rate.service';

export type BcvAmountPatch = {
  amount: Prisma.Decimal;
  bcvRateApplied: Prisma.Decimal;
  bcvRateDate: Date;
};

export async function buildCanonicalUsdPatchForDay(
  bcv: BcvRateService,
  rateYmd: string,
  amount: number,
  amountCurrency: 'USD' | 'BS' | undefined,
): Promise<BcvAmountPatch> {
  const { vesPerUsd, rateDate } = await bcv.getVesPerUsdForCalendarDay(rateYmd);
  const amountUsd = resolveAmountUsd(
    amount,
    amountCurrency,
    vesPerUsd.toString(),
  );
  return {
    amount: toStoredUsdAmount(amountUsd),
    bcvRateApplied: vesPerUsd,
    bcvRateDate: rateDate,
  };
}

/** Día de tasa del movimiento; si no hay fecha, el calendario Caracas de hoy. */
export function movementRateYmd(movementDate: Date | null | undefined): string {
  if (!movementDate) {
    return formatYmdInCaracas();
  }
  return movementDate.toISOString().slice(0, 10);
}
