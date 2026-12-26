import { createHash, randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';

export const EXPENSE_CREATE_ENDPOINT = 'POST /me/expenses';
export const EXPENSE_RECEIPT_CREATE_ENDPOINT = 'POST /me/expenses/with-receipt';

export const IDEMPOTENCY_BODY_MISMATCH =
  'Idempotency-Key reutilizada con un cuerpo distinto al original';

export type ExpenseCreateResult<T> = {
  expense: T;
  replayed: boolean;
};

export type IdempotencyClaim = {
  userId: string;
  endpoint: string;
  idempotencyKey: string;
  requestHash: string;
  expenseId: string;
};

/** Header en blanco tras trim cuenta como cliente legado, sin clave. */
export function normalizeIdempotencyKey(
  raw: string | undefined,
): string | undefined {
  const key = raw?.trim();
  return key ? key : undefined;
}

export function hashExpenseCreateBody(payload: unknown): string {
  return createHash('sha256').update(stableJson(payload)).digest('hex');
}

export function hashReceiptCreateBody(
  fields: Record<string, unknown>,
  fileBytes: Buffer,
): string {
  const fileHash = createHash('sha256').update(fileBytes).digest('hex');
  return hashExpenseCreateBody({ ...fields, fileHash });
}

export function newExpenseId(): string {
  return randomUUID();
}

export function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'P2002'
  );
}

export function assertSameIdempotencyBody(
  storedHash: string,
  requestHash: string,
): void {
  if (storedHash !== requestHash) {
    throw new ConflictException(IDEMPOTENCY_BODY_MISMATCH);
  }
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  const body = entries
    .map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`)
    .join(',');
  return `{${body}}`;
}
