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
    incomeWrite,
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

  it('actualiza gasto, ingreso e inventario desde el callback corto', async () => {
    const {
      service,
      api,
      me,
      expenseWrite,
      incomeWrite,
      inventoryItems,
      resolver,
      pending,
    } = buildService();
    const shortId = 'aaaaaaaa';
    resolver.toShortId.mockReturnValue(shortId);
    resolver.resolveShortId.mockReturnValue(EXPENSE_ID);
    me.getState.mockResolvedValue({
      preferences: { defaultCurrency: 'USD' },
      expenses: [
        {
          id: EXPENSE_ID,
          title: 'Cafe',
          amount: 2,
          category: 'Hogar',
        },
      ],
      incomes: [
        {
          id: EXPENSE_ID,
          title: 'Sueldo',
          amount: 10,
          source: 'Salario',
        },
      ],
      profiles: [{ id: 'com-1', name: 'Tienda', type: 'comercio' }],
    });
    expenseWrite.updateExpenseFields.mockResolvedValue({
      amount: 9,
      category: 'Hogar',
      title: 'Cafe',
    });
    incomeWrite.updateIncomeFields.mockResolvedValue({
      amount: 11,
      source: 'Salario',
      title: 'Sueldo',
    });
    inventoryItems.listItems.mockResolvedValue([
      { id: EXPENSE_ID, name: 'Pan' },
    ]);
    inventoryItems.updateItem.mockResolvedValue({ name: 'Pan' });

    pending.get.mockResolvedValue({
      rawText: 'cambiar',
      pendingUpdate: {
        kind: 'expense',
        id: EXPENSE_ID,
        newAmount: 9,
        newAmountCurrency: 'USD',
      },
    });
    await expect(
      service.handleEntityCallback('chat-1', USER, `tg:upd:e:${shortId}`),
    ).resolves.toBe(true);
    expect(expenseWrite.updateExpenseFields).toHaveBeenCalled();

    pending.get.mockResolvedValue({
      rawText: 'cambiar',
      pendingUpdate: { kind: 'income', id: EXPENSE_ID, newAmount: 11 },
    });
    await service.handleEntityCallback('chat-1', USER, `tg:upd:i:${shortId}`);
    expect(incomeWrite.updateIncomeFields).toHaveBeenCalled();

    pending.get.mockResolvedValue({
      rawText: 'precio',
      pendingUpdate: { kind: 'inventory', id: EXPENSE_ID, salePrice: 2.5 },
    });
    await service.handleEntityCallback('chat-1', USER, `tg:upd:p:${shortId}`);
    expect(inventoryItems.updateItem).toHaveBeenCalledWith(
      'com-1',
      EXPENSE_ID,
      USER.userId,
      { salePrice: 2.5 },
    );

    pending.get.mockResolvedValue({
      rawText: 'precio',
      pendingUpdate: { kind: 'inventory', id: EXPENSE_ID, newAmount: 3 },
    });
    await service.handleEntityCallback('chat-1', USER, `tg:upd:p:${shortId}`);
    expect(api.sendMessage).toHaveBeenCalled();
  });

  it('aplica el pick único de gasto e ingreso y el monto pendiente de ingreso', async () => {
    const {
      service,
      me,
      expenseWrite,
      incomeWrite,
      resolver,
      pending,
      parser,
    } = buildService();
    me.getState.mockResolvedValue({
      preferences: { defaultCurrency: 'USD' },
      expenses: [],
      incomes: [],
      profiles: [],
    });
    resolver.matchExpenses.mockReturnValue([
      { kind: 'expense', id: EXPENSE_ID, label: 'Cafe' },
    ]);
    expenseWrite.updateExpenseFields.mockResolvedValue({
      amount: 4,
      category: 'Hogar',
      title: 'Cafe',
    });
    await service.dispatchMutation(
      'chat-1',
      USER,
      {
        type: 'update_expense',
        rawText: 'cambiar cafe a 4',
        newAmount: 4,
        newAmountCurrency: 'USD',
      },
      { expenses: [], incomes: [], profiles: [] } as never,
    );
    expect(expenseWrite.updateExpenseFields).toHaveBeenCalled();

    resolver.matchIncomes.mockReturnValue([
      { kind: 'income', id: EXPENSE_ID, label: 'Sueldo' },
    ]);
    incomeWrite.updateIncomeFields.mockResolvedValue({
      amount: 8,
      source: 'Salario',
      title: 'Sueldo',
    });
    await service.dispatchMutation(
      'chat-1',
      USER,
      {
        type: 'update_income',
        rawText: 'cambiar sueldo a 8',
        newAmount: 8,
      },
      { expenses: [], incomes: [], profiles: [] } as never,
    );
    expect(incomeWrite.updateIncomeFields).toHaveBeenCalled();

    pending.get.mockResolvedValue({
      rawText: 'cambiar ingreso',
      pendingUpdate: { kind: 'income', id: EXPENSE_ID },
    });
    parser.extractAmountWithCurrency.mockReturnValue({
      amount: 15,
      currency: 'USD',
    });
    await service.tryCompletePendingAmount('chat-1', USER, '15');
    expect(incomeWrite.updateIncomeFields).toHaveBeenCalledWith(
      USER,
      EXPENSE_ID,
      { amount: 15, amountCurrency: 'USD' },
    );
  });

  it('si el callback de update falla con un valor que no es Error, avisa igual', async () => {
    const { service, api, me, expenseWrite, resolver, pending } =
      buildService();
    resolver.resolveShortId.mockReturnValue(EXPENSE_ID);
    me.getState.mockResolvedValue({
      preferences: { defaultCurrency: 'USD' },
      expenses: [
        { id: EXPENSE_ID, title: 'Cafe', amount: 2, category: 'Hogar' },
      ],
      incomes: [],
      profiles: [],
    });
    pending.get.mockResolvedValue({
      rawText: 'cambiar',
      pendingUpdate: { kind: 'expense', id: EXPENSE_ID, newAmount: 5 },
    });
    expenseWrite.updateExpenseFields.mockRejectedValue('sin mensaje');

    await service.handleEntityCallback('chat-1', USER, 'tg:upd:e:aaaaaaaa');

    expect(api.sendMessage).toHaveBeenCalledWith(
      'chat-1',
      expect.stringContaining('Error'),
    );

    expenseWrite.updateExpenseFields.mockRejectedValue(
      new Error('monto inválido'),
    );
    await service.handleEntityCallback('chat-1', USER, 'tg:upd:e:aaaaaaaa');
    expect(api.sendMessage).toHaveBeenCalledWith(
      'chat-1',
      expect.stringContaining('monto inválido'),
    );
  });
});
