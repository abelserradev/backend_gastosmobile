import { Controller, Get, INestApplication, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { CacheService } from '../common/cache/cache.service';
import { ApiKeyGuard } from '../common/guards/api-key.guard';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { JwtStrategy } from './jwt.strategy';

const TEST_API_KEY = 'hardening-test-api-key';
const TEST_JWT_SECRET = 'hardening-test-jwt-secret-32chars';

let meHandlerCalls = 0;
let bcvHandlerCalls = 0;

@Controller('me')
class ProbeMeController {
  @Get()
  getMe() {
    meHandlerCalls += 1;
    return { ok: true, probe: 'me' };
  }
}

@Controller('bcv')
class ProbeBcvController {
  @Get('oficial-por-dia')
  oficialPorDia() {
    bcvHandlerCalls += 1;
    return { ok: true, probe: 'bcv' };
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
    }),
    PassportModule.register({ defaultStrategy: 'jwt' }),
  ],
  controllers: [ProbeMeController, ProbeBcvController, AuthController],
  providers: [
    JwtStrategy,
    JwtAuthGuard,
    ApiKeyGuard,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: AuthService, useValue: {} },
    {
      provide: CacheService,
      useValue: {
        isUsingRedis: () => false,
        ping: () => Promise.resolve(true),
      },
    },
  ],
})
class IsolatedAuthProofModule {}

describe('Auth guards HTTP aislados (S1–S4, S25)', () => {
  let app: INestApplication;
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousApiKey = process.env.SECRET_API_KEY;
  const previousJwt = process.env.JWT_SECRET;

  beforeAll(async () => {
    delete process.env.DATABASE_URL;
    process.env.SECRET_API_KEY = TEST_API_KEY;
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    const moduleRef = await Test.createTestingModule({
      imports: [IsolatedAuthProofModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (previousDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = previousDatabaseUrl;
    }
    if (previousApiKey === undefined) {
      delete process.env.SECRET_API_KEY;
    } else {
      process.env.SECRET_API_KEY = previousApiKey;
    }
    if (previousJwt === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousJwt;
    }
  });

  beforeEach(() => {
    meHandlerCalls = 0;
    bcvHandlerCalls = 0;
  });

  it('test_s1_jwt_protected_route_without_jwt_returns_401', async () => {
    const me = await request(app.getHttpServer())
      .get('/api/me')
      .set('X-API-KEY', TEST_API_KEY);

    expect(me.status).toBe(401);
    expect(meHandlerCalls).toBe(0);

    const bcv = await request(app.getHttpServer())
      .get('/api/bcv/oficial-por-dia')
      .set('X-API-KEY', TEST_API_KEY);

    expect(bcv.status).toBe(401);
    expect(bcvHandlerCalls).toBe(0);
  });

  it('test_s2_jwt_protected_route_without_api_key_returns_401_falta_x_api_key', async () => {
    const actual = await request(app.getHttpServer()).get('/api/me');

    expect(actual.status).toBe(401);
    expect(actual.body.message).toBe('Falta X-API-KEY');
    expect(meHandlerCalls).toBe(0);
  });

  it('test_s2 clave vacía tras trim también responde Falta X-API-KEY', async () => {
    const actual = await request(app.getHttpServer())
      .get('/api/me')
      .set('X-API-KEY', '   ');

    expect(actual.status).toBe(401);
    expect(actual.body.message).toBe('Falta X-API-KEY');
  });

  it('test_s3_jwt_protected_route_with_invalid_api_key_returns_401', async () => {
    const wrong = await request(app.getHttpServer())
      .get('/api/me')
      .set('X-API-KEY', 'definitely-not-the-secret');

    expect(wrong.status).toBe(401);
    expect(wrong.body.message).toBe('X-API-KEY inválida');
    expect(meHandlerCalls).toBe(0);

    const differentLength = await request(app.getHttpServer())
      .get('/api/me')
      .set('x-api-key', 'short');

    expect(differentLength.status).toBe(401);
    expect(differentLength.body.message).toBe('X-API-KEY inválida');
  });

  it('test_s4_auth_proofs_do_not_write_shared_database', () => {
    const specSource = readFileSync(__filename, 'utf8');
    const importLines = specSource
      .split('\n')
      .filter((line) => line.startsWith('import '));

    expect(importLines.join('\n')).not.toMatch(/app\.module/);
    expect(importLines.join('\n')).not.toMatch(/PrismaService/);
    expect(importLines.join('\n')).not.toMatch(/PrismaModule/);
    expect(process.env.DATABASE_URL).toBeUndefined();
    expect(__filename.replace(/\\/g, '/')).toContain(
      '/src/auth/auth-guards.http.spec.ts',
    );
  });

  it('test_s4 CI ejecuta las pruebas S1–S3 en pnpm test', () => {
    const ci = readFileSync(
      join(__dirname, '..', '..', '.github', 'workflows', 'ci.yml'),
      'utf8',
    );
    expect(ci).toMatch(/pnpm test/);
  });

  it('test_s25_auth_health_remains_public_without_jwt', async () => {
    const actual = await request(app.getHttpServer()).get('/api/auth/health');

    expect(actual.status).not.toBe(401);
    expect(actual.status).toBe(200);
    expect(actual.body.ok).toBe(true);
  });
});
