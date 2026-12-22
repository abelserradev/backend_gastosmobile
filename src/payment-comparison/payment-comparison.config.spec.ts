import { ConfigService } from '@nestjs/config';
import { isPaymentComparisonEnabled } from './payment-comparison.config';

describe('isPaymentComparisonEnabled', () => {
  function configWith(raw: string | undefined): ConfigService {
    return {
      get: jest.fn((key: string, fallback?: string) => {
        if (key === 'PAYMENT_COMPARISON_ENABLED') {
          return raw ?? fallback;
        }
        return fallback;
      }),
    } as unknown as ConfigService;
  }

  it.each(['true', '1', 'ON', 'yes'])('habilita con valor truthy %s', (raw) => {
    expect(isPaymentComparisonEnabled(configWith(raw))).toBe(true);
  });

  it.each(['false', '0', 'off', undefined])(
    'deshabilita con valor %s',
    (raw) => {
      expect(isPaymentComparisonEnabled(configWith(raw))).toBe(false);
    },
  );
});
