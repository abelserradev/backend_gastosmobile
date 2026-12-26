import { Prisma } from '@prisma/client';

export type AmountCurrency = 'USD' | 'BS';

/**
 * Convierte el monto capturado a USD canónico.
 * La división IEEE de `number` desvía céntimos (p. ej. 0.3/0.1); Decimal y half-up
 * dejan el valor representable en Decimal(14, 2).
 */
export function resolveAmountUsd(
  amount: number,
  amountCurrency: AmountCurrency | undefined,
  vesPerUsd: number | string,
): number {
  if (amountCurrency !== 'BS') {
    return amount;
  }
  // La tasa BCV llega como Decimal; String evita pasar por IEEE antes de dividir.
  const rateText =
    typeof vesPerUsd === 'number' ? String(vesPerUsd) : vesPerUsd.trim();
  let rate: Prisma.Decimal;
  try {
    rate = new Prisma.Decimal(rateText);
  } catch {
    throw new Error('Tasa BCV inválida');
  }
  if (!rate.isFinite() || rate.lte(0)) {
    throw new Error('Tasa BCV inválida');
  }
  const quotient = new Prisma.Decimal(String(amount)).div(rate);
  return quotient.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toNumber();
}

/** Persistimos Decimal, no float, para no reintroducir error IEEE al guardar. */
export function toStoredUsdAmount(amountUsd: number): Prisma.Decimal {
  return new Prisma.Decimal(amountUsd.toFixed(2));
}
