import { Prisma } from '@prisma/client';
import { resolveAmountUsd } from './amount-currency.util';

describe('resolveAmountUsd', () => {
  it('devuelve el mismo monto en USD', () => {
    expect(resolveAmountUsd(25, 'USD', 51.5)).toBe(25);
    expect(resolveAmountUsd(25, undefined, 51.5)).toBe(25);
  });

  it('convierte Bs a USD con tasa BCV', () => {
    expect(resolveAmountUsd(5150, 'BS', 51.5)).toBeCloseTo(100, 2);
  });

  it('rechaza tasa inválida al convertir BS', () => {
    expect(() => resolveAmountUsd(100, 'BS', 0)).toThrow('Tasa BCV inválida');
  });

  it('test_s9_resolve_amount_usd_uses_decimal_division', () => {
    expect(resolveAmountUsd(25, 'USD', 51.5)).toBe(25);
    expect(resolveAmountUsd(25, undefined, 51.5)).toBe(25);
    expect(resolveAmountUsd(5150, 'BS', 51.5)).toBe(100);
    expect(() => resolveAmountUsd(100, 'BS', 0)).toThrow('Tasa BCV inválida');
    expect(() => resolveAmountUsd(100, 'BS', Number.NaN)).toThrow(
      'Tasa BCV inválida',
    );
    expect(() => resolveAmountUsd(100, 'BS', -1)).toThrow('Tasa BCV inválida');

    const ieeeQuotient = 0.3 / 0.1;
    const decimalQuotient = new Prisma.Decimal('0.3')
      .div(new Prisma.Decimal('0.1'))
      .toNumber();
    expect(ieeeQuotient).not.toBe(decimalQuotient);

    const actual = resolveAmountUsd(0.3, 'BS', 0.1);
    expect(actual).toBe(decimalQuotient);
    expect(actual).not.toBe(ieeeQuotient);
  });

  it('test_s10_bs_to_usd_rounds_half_up_to_two_decimals', () => {
    // 122.5 / 100 = 1.225 → half-up a 1.23
    expect(resolveAmountUsd(122.5, 'BS', 100)).toBe(1.23);
    expect(resolveAmountUsd(122.4, 'BS', 100)).toBe(1.22);
    expect(resolveAmountUsd(0, 'BS', 51.5)).toBe(0);
  });
});
