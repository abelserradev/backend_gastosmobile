import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * Modos de ciclo presupuestario soportados (FEAT-001).
 */
export enum BudgetCycleMode {
  /** Comportamiento calendario tradicional (mes natural). */
  CALENDAR_MONTH = 'calendar_month',
  /** Corte mensual configurable (día específico como fin del periodo). */
  MONTHLY_CUTOFF = 'monthly_cutoff',
}

/**
 * Configuración del ciclo presupuestario (FEAT-001).
 * Permite al usuario definir cuándo cierra su periodo de gastos.
 */
export class BudgetCycleConfig {
  /** Modo de ciclo: calendario natural o corte configurable. */
  @IsEnum(BudgetCycleMode)
  mode!: BudgetCycleMode;

  /**
   * Día del mes que CIERRA el periodo (corte).
   * 1–31; meses sin ese día usan el último día (ver caracas-date.getEffectiveCutoffDate).
   */
  @IsInt()
  @Min(1)
  @Max(31)
  cutoffDay!: number;
}

/**
 * Reglas efectivas (servicio):
 * - USD: obligatorio `monthlyIncome` mayor que cero.
 * - BS: `monthlyIncomeBs` (cliente nuevo) o `monthlyIncome` (cliente viejo: USD congelado al guardar).
 * - MIXED: `monthlyIncome` es solo la parte en dólares y `monthlyIncomeBs` la parte en bolívares.
 * - Si falta `incomeMode`, se infiere de `defaultCurrency` para no romper clientes viejos.
 */
export class UpdatePreferencesDto {
  @IsIn(['USD', 'BS'])
  defaultCurrency!: 'USD' | 'BS';

  @IsOptional()
  @IsIn(['USD', 'BS', 'MIXED'])
  incomeMode?: 'USD' | 'BS' | 'MIXED';

  @Type(() => Number)
  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlyIncome?: number;

  @Type(() => Number)
  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlyIncomeBs?: number;

  /** Renovación mensual con sobrante: true suma el saldo al mes entrante. */
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  applySurplus?: boolean;

  /**
   * Configuración del ciclo presupuestario (FEAT-001).
   * Si no se envía, se mantienen los valores actuales o defaults.
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => BudgetCycleConfig)
  budgetCycle?: BudgetCycleConfig;
}
