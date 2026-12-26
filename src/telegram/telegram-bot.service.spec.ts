import { BadRequestException } from '@nestjs/common';
import { TelegramBotService } from './telegram-bot.service';
import type { ParsedTelegramIntent, TelegramUpdate } from './telegram.types';

const USER_LINK = {
  user: { id: 'u1', email: 'u@test.com' },
  defaultProfileId: 'p1',
};

function state(overrides: Record<string, unknown> = {}) {
  return {
    categories: [{ name: 'Hogar' }],
    incomeSources: [{ name: 'Salario' }],
    preferences: { defaultCurrency: 'USD', effectiveMonthlyIncomeUsd: 100 },
    expenses: [{ amount: 20 }],
    incomes: [{ title: 'Sueldo', amount: 50, source: 'Salario' }],
    activePeriod: { label: 'Octubre' },
    ...overrides,
  };
}

function buildBot() {
  const api = {
    sendMessage: jest.fn().mockResolvedValue(undefined),
    answerCallbackQuery: jest.fn().mockResolvedValue(undefined),
    getBotUsername: jest.fn().mockReturnValue('gastos_bot'),
  };
  const linkService = {
    findActiveLinkByTelegramUserId: jest.fn(),
    linkByCode: jest.fn().mockResolvedValue(undefined),
  };
  const parser = { parse: jest.fn() };
  const pending = {
    get: jest.fn().mockResolvedValue(null),
    save: jest.fn().mockResolvedValue(undefined),
    clear: jest.fn().mockResolvedValue(undefined),
  };
  const me = { getState: jest.fn().mockResolvedValue(state()) };
  const expenseWrite = {
    createExpense: jest.fn().mockResolvedValue({
      expense: {
        title: 'Cafe',
        amount: 2,
        category: 'Hogar',
        bcvRateApplied: null,
      },
    }),
  };
  const incomeWrite = {
    createIncome: jest.fn().mockResolvedValue({
      title: 'Sueldo',
      amount: 50,
      source: 'Salario',
      bcvRateApplied: 40,
    }),
  };
  const mutations = {
    isMutationIntent: jest.fn().mockReturnValue(false),
    dispatchMutation: jest.fn().mockResolvedValue(undefined),
    tryCompletePendingAmount: jest.fn().mockResolvedValue(false),
    handleEntityCallback: jest.fn().mockResolvedValue(false),
  };

  const service = new TelegramBotService(
    api as never,
    linkService as never,
    parser as never,
    pending as never,
    me as never,
    expenseWrite as never,
    incomeWrite as never,
    mutations as never,
  );

  return {
    service,
    api,
    linkService,
    parser,
    pending,
    me,
    expenseWrite,
    incomeWrite,
    mutations,
  };
}

function textUpdate(text: string): TelegramUpdate {
  return {
    update_id: 1,
    message: {
      message_id: 1,
      date: 1,
      text,
      from: { id: 77, username: 'ana' },
      chat: { id: 55, type: 'private' },
    },
  };
}

function callback(data: string, chatId: number | null = 55) {
  return {
    update_id: 2,
    callback_query: {
      id: 'cb-1',
      from: { id: 77 },
      data,
      message:
        chatId == null
          ? undefined
          : {
              message_id: 2,
              date: 1,
              chat: { id: chatId, type: 'private' },
            },
    },
  } satisfies TelegramUpdate;
}

describe('TelegramBotService', () => {
  it('ignora updates sin texto útil', async () => {
    const { service, api } = buildBot();
    await service.handleUpdate({ update_id: 1 });
    await service.handleUpdate(textUpdate('   '));
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it('sin vínculo responde ayuda o el aviso de cuenta', async () => {
    const bot = buildBot();
    bot.linkService.findActiveLinkByTelegramUserId.mockResolvedValue(null);
    bot.parser.parse.mockReturnValue({ type: 'help', rawText: 'ayuda' });

    await bot.service.handleUpdate(textUpdate('ayuda'));
    expect(bot.api.sendMessage).toHaveBeenCalledWith(
      '55',
      expect.stringContaining('gastos_bot'),
    );

    bot.parser.parse.mockReturnValue({ type: 'unknown', rawText: '/start' });
    await bot.service.handleUpdate(textUpdate('/start'));

    bot.parser.parse.mockReturnValue({ type: 'expense', rawText: 'gasté 2' });
    await bot.service.handleUpdate(textUpdate('gasté 2'));
    expect(bot.api.sendMessage).toHaveBeenLastCalledWith(
      '55',
      expect.stringContaining('vincul'),
    );
  });

  it('vincula la cuenta y avisa si el código falla', async () => {
    const bot = buildBot();
    bot.parser.parse.mockReturnValue({
      type: 'link',
      linkCode: 'ABC123',
      rawText: 'vincular ABC123',
    });

    await bot.service.handleUpdate(textUpdate('vincular ABC123'));
    expect(bot.linkService.linkByCode).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'ABC123', chatId: '55' }),
    );

    bot.linkService.linkByCode.mockRejectedValueOnce('sin detalle');
    await bot.service.handleUpdate(textUpdate('vincular ABC123'));
    expect(bot.api.sendMessage).toHaveBeenLastCalledWith(
      '55',
      expect.stringContaining('No se pudo vincular'),
    );
  });

  it('cierra un monto pendiente antes de interpretar el texto', async () => {
    const bot = buildBot();
    bot.linkService.findActiveLinkByTelegramUserId.mockResolvedValue(USER_LINK);
    bot.parser.parse.mockReturnValue({ type: 'unknown', rawText: 'hola' });
    bot.pending.get.mockResolvedValue({
      rawText: 'cambiar',
      pendingUpdate: { kind: 'expense', id: 'e1' },
    });
    bot.mutations.tryCompletePendingAmount.mockResolvedValue(true);

    await bot.service.handleUpdate(textUpdate('25'));

    expect(bot.mutations.tryCompletePendingAmount).toHaveBeenCalled();
    expect(bot.me.getState).not.toHaveBeenCalled();
  });

  it('no trata como pendiente un update que ya tiene monto', async () => {
    const bot = buildBot();
    bot.linkService.findActiveLinkByTelegramUserId.mockResolvedValue(USER_LINK);
    bot.pending.get.mockResolvedValue({
      rawText: 'cambiar',
      pendingUpdate: { kind: 'expense', id: 'e1', newAmount: 10 },
    });
    bot.parser.parse.mockReturnValue({ type: 'help', rawText: 'ayuda' });

    await bot.service.handleUpdate(textUpdate('ayuda'));

    expect(bot.mutations.tryCompletePendingAmount).not.toHaveBeenCalled();
    expect(bot.api.sendMessage).toHaveBeenCalled();
  });

  it('registra gasto e ingreso y usa la moneda por defecto', async () => {
    const bot = buildBot();
    bot.linkService.findActiveLinkByTelegramUserId.mockResolvedValue(USER_LINK);
    bot.me.getState.mockResolvedValue(
      state({ preferences: { defaultCurrency: 'BS' } }),
    );
    const expense: ParsedTelegramIntent = {
      type: 'expense',
      amount: 5000,
      categoryName: 'Hogar',
      rawText: 'gasté 5000 bs',
    };
    bot.parser.parse.mockReturnValue(expense);

    await bot.service.handleUpdate(textUpdate('gasté 5000 bs'));
    expect(bot.expenseWrite.createExpense).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1' }),
      expect.objectContaining({ amountCurrency: 'BS', profileId: 'p1' }),
    );

    bot.parser.parse.mockReturnValue({
      type: 'income',
      amount: 20,
      amountCurrency: 'USD',
      sourceName: 'Salario',
      rawText: 'cobré 20',
    });
    await bot.service.handleUpdate(textUpdate('cobré 20'));
    expect(bot.incomeWrite.createIncome).toHaveBeenCalled();
  });

  it('delega mutaciones y consultas de resumen e ingresos', async () => {
    const bot = buildBot();
    bot.linkService.findActiveLinkByTelegramUserId.mockResolvedValue(USER_LINK);
    bot.mutations.isMutationIntent.mockReturnValue(true);
    bot.parser.parse.mockReturnValue({
      type: 'query_expenses',
      rawText: 'mis gastos',
    });
    await bot.service.handleUpdate(textUpdate('mis gastos'));
    expect(bot.mutations.dispatchMutation).toHaveBeenCalled();

    bot.mutations.isMutationIntent.mockReturnValue(false);
    bot.parser.parse.mockReturnValue({
      type: 'query_summary',
      rawText: 'resumen',
    });
    await bot.service.handleUpdate(textUpdate('resumen'));

    bot.parser.parse.mockReturnValue({
      type: 'query_incomes',
      rawText: 'ingresos',
    });
    await bot.service.handleUpdate(textUpdate('ingresos'));
    expect(bot.api.sendMessage).toHaveBeenCalled();
  });

  it('pide aclaración si no hay monto o el tipo no es alta', async () => {
    const bot = buildBot();
    bot.linkService.findActiveLinkByTelegramUserId.mockResolvedValue(USER_LINK);
    bot.parser.parse.mockReturnValue({
      type: 'unknown',
      amount: 12,
      amountCurrency: 'USD',
      rawText: '12',
    });
    await bot.service.handleUpdate(textUpdate('12'));
    expect(bot.pending.save).toHaveBeenCalled();
    expect(bot.api.sendMessage.mock.calls[0][1]).toContain('$12.00');

    bot.parser.parse.mockReturnValue({ type: 'unknown', rawText: 'hola' });
    await bot.service.handleUpdate(textUpdate('hola'));
    expect(bot.api.sendMessage.mock.calls.at(-1)?.[1]).toContain(
      'No entendí el monto',
    );

    bot.me.getState.mockResolvedValue(
      state({ preferences: { defaultCurrency: 'BS' } }),
    );
    bot.parser.parse.mockReturnValue({
      type: 'link',
      amount: 800,
      rawText: '800',
    });
    await bot.service.handleUpdate(textUpdate('800'));
    expect(bot.api.sendMessage.mock.calls.at(-1)?.[1]).toContain('Bs');
  });

  it('traduce errores de despacho según el mensaje', async () => {
    const bot = buildBot();
    bot.linkService.findActiveLinkByTelegramUserId.mockResolvedValue(USER_LINK);
    bot.parser.parse.mockReturnValue({
      type: 'expense',
      amount: 3,
      rawText: 'gasté 3',
    });
    bot.expenseWrite.createExpense.mockRejectedValueOnce(
      new BadRequestException('Crea un perfil'),
    );
    await bot.service.handleUpdate(textUpdate('gasté 3'));
    expect(bot.api.sendMessage.mock.calls.at(-1)?.[1]).toContain('perfil');

    bot.expenseWrite.createExpense.mockRejectedValueOnce(new Error('sin red'));
    await bot.service.handleUpdate(textUpdate('gasté 3'));
    expect(bot.api.sendMessage.mock.calls.at(-1)?.[1]).toContain('sin red');

    bot.expenseWrite.createExpense.mockRejectedValueOnce('raro');
    await bot.service.handleUpdate(textUpdate('gasté 3'));
    expect(bot.api.sendMessage.mock.calls.at(-1)?.[1]).toContain(
      'Error desconocido',
    );
  });

  it('resuelve callbacks de intención pendiente', async () => {
    const bot = buildBot();
    bot.linkService.findActiveLinkByTelegramUserId.mockResolvedValue(USER_LINK);

    await bot.service.handleUpdate(callback('tg:intent:cancel', null));
    expect(bot.api.answerCallbackQuery).not.toHaveBeenCalled();

    await bot.service.handleUpdate(callback('tg:intent:cancel'));
    expect(bot.pending.clear).toHaveBeenCalledWith('55');

    bot.linkService.findActiveLinkByTelegramUserId.mockResolvedValueOnce(null);
    await bot.service.handleUpdate(callback('tg:intent:expense'));

    bot.mutations.handleEntityCallback.mockResolvedValueOnce(true);
    await bot.service.handleUpdate(callback('tg:pick:del:e:abcd1234'));

    bot.pending.get.mockResolvedValueOnce(null);
    await bot.service.handleUpdate(callback('tg:intent:expense'));
    expect(bot.api.sendMessage.mock.calls.at(-1)?.[1]).toContain('expiró');

    bot.pending.get.mockResolvedValue({
      rawText: '30',
      amount: 30,
      amountCurrency: 'USD',
    });
    await bot.service.handleUpdate(callback('tg:intent:other'));
    expect(bot.api.sendMessage.mock.calls.at(-1)?.[1]).toContain(
      'Falta el monto',
    );

    bot.pending.get.mockResolvedValue({ rawText: 'sin monto' });
    await bot.service.handleUpdate(callback('tg:intent:income'));

    bot.pending.get.mockResolvedValue({
      rawText: 'gasté 30',
      amount: 30,
      amountCurrency: 'USD',
      categoryName: 'Hogar',
      title: 'Cafe',
    });
    await bot.service.handleUpdate(callback('tg:intent:expense'));
    expect(bot.expenseWrite.createExpense).toHaveBeenCalled();

    bot.pending.get.mockResolvedValue({
      rawText: 'cobré 40',
      amount: 40,
    });
    await bot.service.handleUpdate(callback('tg:intent:income'));
    expect(bot.incomeWrite.createIncome).toHaveBeenCalled();

    bot.pending.get.mockResolvedValue({
      rawText: 'gasté 30',
      amount: 30,
    });
    bot.expenseWrite.createExpense.mockRejectedValueOnce(
      new Error('falló alta'),
    );
    await bot.service.handleUpdate(callback('tg:intent:expense'));
    expect(bot.api.sendMessage.mock.calls.at(-1)?.[1]).toContain('falló alta');

    bot.expenseWrite.createExpense.mockRejectedValueOnce('x');
    await bot.service.handleUpdate(callback('tg:intent:expense'));
    expect(bot.api.sendMessage.mock.calls.at(-1)?.[1]).toContain('Error');
  });
});
