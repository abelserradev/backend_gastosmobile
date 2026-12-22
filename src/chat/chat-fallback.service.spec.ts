import { ChatFallbackService } from './chat-fallback.service';
import { ChatKnowledgeService } from './chat-knowledge.service';

describe('ChatFallbackService — ingreso mensual vs extras', () => {
  const service = new ChatFallbackService(new ChatKnowledgeService());

  it('explica setup/presupuesto al preguntar cómo configurar el ingreso mensual', () => {
    const actual = service.construirRespuesta(
      '¿Cómo configuro mi ingreso mensual?',
    );
    expect(actual.toLowerCase()).toContain('ingreso mensual estimado');
    expect(actual).toMatch(/setup|onboarding|presupuesto|Ingreso Mensual/i);
    expect(actual.toLowerCase()).not.toMatch(
      /registras entradas del mes \(salario, ventas/,
    );
    expect(actual).toMatch(/Nuevo cuadro/i);
  });

  it('orienta a ingresos extras cuando preguntan por registrar un ingreso', () => {
    const actual = service.construirRespuesta(
      '¿Cómo registro un ingreso del mes?',
    );
    expect(actual.toLowerCase()).toContain('ingresos extras');
    expect(actual).toMatch(/Nuevo cuadro/i);
  });
});
