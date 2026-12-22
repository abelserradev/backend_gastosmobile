import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isPaymentComparisonEnabled } from '../payment-comparison.config';

/** Mensaje estable para FE cuando el flag está apagado (evita el "Not Found" genérico de Nest). */
export const PAYMENT_COMPARISON_DISABLED_MESSAGE =
  'La comparación de pagos no está disponible';

/** GC-001: con flag apagado, /api/me/comparisons* responde 404. */
@Injectable()
export class PaymentComparisonEnabledGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(): boolean {
    if (!isPaymentComparisonEnabled(this.config)) {
      throw new NotFoundException(PAYMENT_COMPARISON_DISABLED_MESSAGE);
    }
    return true;
  }
}
