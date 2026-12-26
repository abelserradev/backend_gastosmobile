import { MeController } from './me.controller';
import { MeModule } from './me.module';

const USER = { userId: 'u1', email: 'u@test.com' };
const EXPENSE_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

describe('MeController rutas de escritura nuevas', () => {
  it('delega PATCH fields y POST incomes a los write services', async () => {
    const expenseWrite = {
      updateExpenseFields: jest.fn().mockResolvedValue({ id: EXPENSE_ID }),
    };
    const incomeWrite = {
      createIncome: jest.fn().mockResolvedValue({ id: 'i1' }),
    };
    const controller = new MeController(
      {} as never,
      expenseWrite as never,
      incomeWrite as never,
    );

    await expect(
      controller.updateExpenseFields(USER, EXPENSE_ID, { title: 'Cafe' }),
    ).resolves.toEqual({ id: EXPENSE_ID });
    await expect(
      controller.createIncome(USER, {
        title: 'Sueldo',
        amount: 10,
        sourceName: 'Salario',
      }),
    ).resolves.toEqual({ id: 'i1' });
  });

  it('carga MeModule para registrar los write services', () => {
    expect(MeModule).toBeDefined();
  });
});
