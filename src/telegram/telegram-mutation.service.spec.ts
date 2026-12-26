import { TelegramMutationService } from './telegram-mutation.service';

const USER = { userId: 'u1', email: 'u@test.com' };
const EXPENSE_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

function buildService() {
  const api = { sendMessage: jest.fn().mockResolvedValue(undefined) };
  const me = {
    getState: jest.fn(),
    deleteExpenses: jest.fn(),
    deleteIncomes: jest.fn(),
  };
  const expenseWrite = {
    updateExpenseFields: jest.fn(),
  };
  const incomeWrite = {
    updateIncomeFields: jest.fn(),
  };
  const inventoryItems = {
    listItems: jest.fn(),
    deleteItem: jest.fn(),
    updateItem: jest.fn(),
  };
  const resolver = {
    matchExpenses: jest.fn(),
    listAllExpenses: jest.fn(),
    matchIncomes: jest.fn(),
    matchInventoryItems: jest.fn(),
    resolveShortId: jest.fn(),
    toShortId: jest.fn((id: string) => id.replace(/-/g, '').slice(0, 8)),
  };
  const parser = {
    extractAmountWithCurrency: jest.fn(),
  };
  const pending = {
    get: jest.fn(),
    save: jest.fn(),
    clear: jest.fn(),
  };

  const service = new TelegramMutationService(
    api as never,
    me as never,
    expenseWrite as never,
    incomeWrite as never,
    inventoryItems as never,
    resolver as never,
    parser as never,
    pending as never,
  );

  return {
    service,
    api,
    me,
    expenseWrite,
    inventoryItems,
    resolver,
    parser,
    pending,
  };
}

describe('TelegramMutationService', () => {
  it('test_s24_telegram_mutation_service_public_methods', async () => {
    const { service, api, pending, parser } = buildService();

    expect(service.isMutationIntent('update_expense')).toBe(true);
    expect(service.isMutationIntent('query_expenses')).toBe(true);
    expect(service.isMutationIntent('help')).toBe(false);
    expect(service.isMutationIntent('unknown')).toBe(false);

    await service.dispatchMutation(
      'chat-1',
      USER,
      { type: 'help', rawText: 'ayuda' },
      { expenses: [], incomes: [], profiles: [] } as never,
    );
    expect(api.sendMessage).not.toHaveBeenCalled();

    const unrelated = await service.handleEntityCallback(
      'chat-1',
      USER,
      'tg:intent:cancel',
    );
    expect(unrelated).toBe(false);

    pending.get.mockResolvedValue(null);
    const completed = await service.tryCompletePendingAmount(
      'chat-1',
      USER,
      '25',
    );
    expect(completed).toBe(false);
    expect(parser.extractAmountWithCurrency).not.toHaveBeenCalled();
  });

  it('dispatchMutation enruta query_expenses al listado', async () => {
    const { service, api } = buildService();
    await service.dispatchMutation(
      'chat-1',
      USER,
      { type: 'query_expenses', rawText: 'mis gastos' },
      {
        activePeriod: { label: 'Octubre' },
        expenses: [
          {
            title: 'Cafe',
            amount: 2,
            category: 'Hogar',
            isPaid: false,
          },
        ],
        incomes: [],
        profiles: [],
      } as never,
    );
    expect(api.sendMessage).toHaveBeenCalled();
  });

  it('tryCompletePendingAmount llama updateExpenseFields con el monto parseado', async () => {
    const { service, me, expenseWrite, pending, parser } = buildService();
    pending.get.mockResolvedValue({
      rawText: 'cambiar gasto',
      pendingUpdate: { kind: 'expense', id: EXPENSE_ID },
    });
    parser.extractAmountWithCurrency.mockReturnValue({
      amount: 25,
      currency: 'USD',
    });
    me.getState.mockResolvedValue({
      preferences: { defaultCurrency: 'USD' },
      expenses: [],
      incomes: [],
      profiles: [],
    });
    expenseWrite.updateExpenseFields.mockResolvedValue({
      amount: 25,
      category: 'Hogar',
      title: 'Cafe',
    });

    const actual = await service.tryCompletePendingAmount(
      'chat-1',
      USER,
      '25 usd',
    );

    expect(actual).toBe(true);
    expect(expenseWrite.updateExpenseFields).toHaveBeenCalledWith(
      USER,
      EXPENSE_ID,
      {
        amount: 25,
        amountCurrency: 'USD',
      },
    );
  });
});
