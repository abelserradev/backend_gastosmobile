import {
  hashExpenseCreateBody,
  isUniqueConstraintError,
} from './expense-create-idempotency.util';

describe('expense-create-idempotency.util', () => {
  it('solo trata P2002 como choque de unicidad', () => {
    expect(isUniqueConstraintError(null)).toBe(false);
    expect(isUniqueConstraintError('P2002')).toBe(false);
    expect(isUniqueConstraintError({ code: 'P2002' })).toBe(true);
    expect(isUniqueConstraintError({ code: 'P2025' })).toBe(false);
  });

  it('el hash estable incluye arrays del cuerpo', () => {
    const left = hashExpenseCreateBody({ tags: ['a', 'b'], title: 'Cafe' });
    const right = hashExpenseCreateBody({ title: 'Cafe', tags: ['a', 'b'] });
    const other = hashExpenseCreateBody({ title: 'Cafe', tags: ['b', 'a'] });
    expect(left).toBe(right);
    expect(left).not.toBe(other);
  });
});
