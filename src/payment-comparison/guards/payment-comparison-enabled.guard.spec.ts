import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PAYMENT_COMPARISON_DISABLED_MESSAGE,
  PaymentComparisonEnabledGuard,
} from './payment-comparison-enabled.guard';

describe('PaymentComparisonEnabledGuard', () => {
  function buildGuard(
    rawFlag: string | undefined,
  ): PaymentComparisonEnabledGuard {
    const config = {
      get: jest.fn((key: string, fallback?: string) => {
        if (key === 'PAYMENT_COMPARISON_ENABLED') {
          return rawFlag ?? fallback;
        }
        return fallback;
      }),
    } as unknown as ConfigService;
    return new PaymentComparisonEnabledGuard(config);
  }

  it('permite el acceso cuando PAYMENT_COMPARISON_ENABLED es truthy', () => {
    const guard = buildGuard('true');
    expect(guard.canActivate()).toBe(true);
  });

  it('responde 404 en español cuando el flag está apagado', () => {
    const guard = buildGuard('false');
    try {
      guard.canActivate();
      fail('debía lanzar NotFoundException');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(NotFoundException);
      const body = (err as NotFoundException).getResponse();
      expect(body).toMatchObject({
        statusCode: 404,
        message: PAYMENT_COMPARISON_DISABLED_MESSAGE,
      });
    }
  });

  it('trata ausencia de env como deshabilitado (default false)', () => {
    const guard = buildGuard(undefined);
    expect(() => guard.canActivate()).toThrow(NotFoundException);
  });
});
