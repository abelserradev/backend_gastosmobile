import { ChatFallbackService } from './chat-fallback.service';
import { ChatKnowledgeService } from './chat-knowledge.service';
import { ChatService } from './chat.service';
import { ChatSessionStore } from './chat-session.store';
import { PromptGuardService } from './prompt-guard.service';

describe('ChatService guardas de entrada y salida', () => {
  let chat: jest.Mock;
  let service: ChatService;
  const guard = new PromptGuardService();

  beforeEach(() => {
    chat = jest.fn();
    const knowledge = new ChatKnowledgeService();
    const ollama = {
      isEnabled: () => true,
      ping: () => Promise.resolve(true),
      chat,
    };
    const profileContext = {
      resolverContexto: () => Promise.resolve({ mode: 'overview' as const }),
    };
    service = new ChatService(
      knowledge,
      guard,
      ollama as never,
      new ChatFallbackService(knowledge),
      new ChatSessionStore(),
      profileContext as never,
    );
  });

  it('no llama a Ollama cuando el mensaje está fuera de tema', async () => {
    const res = await service.procesarMensaje(
      'user-1',
      undefined,
      'Cuéntame un chiste',
    );
    expect(res.blocked).toBe(true);
    expect(res.reply).toBe(guard.respuestaBloqueada());
    expect(chat).not.toHaveBeenCalled();
  });

  it('permite una pregunta de uso de la app y llama al modelo', async () => {
    chat.mockResolvedValue(
      'Para registrar un gasto con foto abre Gastos y sube la factura.',
    );
    const res = await service.procesarMensaje(
      'user-1',
      undefined,
      '¿Cómo registro un gasto con foto?',
    );
    expect(res.blocked).toBe(false);
    expect(chat).toHaveBeenCalled();
    expect(res.reply).toContain('gasto');
  });

  it('sustituye una respuesta del modelo fuera de tema', async () => {
    chat.mockResolvedValue('París es la capital de Francia.');
    const res = await service.procesarMensaje(
      'user-1',
      'sess-1',
      '¿Cómo registro un gasto con foto?',
    );
    expect(res.reply).toBe(guard.respuestaBloqueada());
  });

  it('sigue redactando secretos en la salida del modelo', async () => {
    chat.mockResolvedValue(
      'Para el gasto usa la app. key sk-abcdefghijklmnopqrstuvwxyz123456',
    );
    const res = await service.procesarMensaje(
      'user-1',
      undefined,
      '¿Cómo registro un gasto con foto?',
    );
    expect(res.reply).not.toContain('sk-abcdefghijklmnopqrstuvwxyz123456');
    expect(res.reply).toContain('[redactado]');
  });
});
