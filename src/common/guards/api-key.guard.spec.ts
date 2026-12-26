import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ExecutionContext } from '@nestjs/common';
import { ApiKeyGuard } from './api-key.guard';

const SECRET = 'configured-secret-key';

function mockContext(
  headers: Record<string, string | string[] | undefined>,
  method = 'GET',
): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ method, headers }),
    }),
  } as ExecutionContext;
}

function guardWithSecret(secret: string | undefined): ApiKeyGuard {
  const config = {
    get: (key: string) => (key === 'SECRET_API_KEY' ? secret : undefined),
  } as ConfigService;
  return new ApiKeyGuard(config);
}

describe('ApiKeyGuard', () => {
  it('test_s5_api_key_guard_covers_allow_missing_invalid_unconfigured_options', () => {
    const guard = guardWithSecret(SECRET);

    expect(
      guard.canActivate(mockContext({ 'x-api-key': `  ${SECRET}  ` })),
    ).toBe(true);

    expect(() => guard.canActivate(mockContext({}))).toThrow(
      UnauthorizedException,
    );
    try {
      guard.canActivate(mockContext({ 'x-api-key': '   ' }));
    } catch (err) {
      expect(err).toBeInstanceOf(UnauthorizedException);
      expect((err as UnauthorizedException).message).toBe('Falta X-API-KEY');
    }

    try {
      guard.canActivate(mockContext({ 'x-api-key': 'wrong-key' }));
      throw new Error('expected invalid key to fail');
    } catch (err) {
      expect(err).toBeInstanceOf(UnauthorizedException);
      expect((err as UnauthorizedException).message).toBe('X-API-KEY inválida');
    }

    const unconfigured = guardWithSecret('   ');
    try {
      unconfigured.canActivate(mockContext({ 'x-api-key': SECRET }));
      throw new Error('expected unconfigured secret to fail');
    } catch (err) {
      expect(err).toBeInstanceOf(UnauthorizedException);
      expect((err as UnauthorizedException).message).toBe(
        'API key no configurada en el servidor',
      );
    }

    expect(guard.canActivate(mockContext({}, 'OPTIONS'))).toBe(true);
  });

  it('usa el primer valor recortado cuando x-api-key llega como array', () => {
    const guard = guardWithSecret(SECRET);
    expect(
      guard.canActivate(
        mockContext({ 'x-api-key': [`  ${SECRET}  `, 'ignored'] }),
      ),
    ).toBe(true);
  });

  it('trata clave de distinta longitud como inválida', () => {
    const guard = guardWithSecret(SECRET);
    expect(() =>
      guard.canActivate(mockContext({ 'x-api-key': 'short' })),
    ).toThrow(UnauthorizedException);
  });
});
