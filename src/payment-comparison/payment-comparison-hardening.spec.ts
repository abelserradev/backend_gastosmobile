import { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import cookieParser from 'cookie-parser';
import * as jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JwtStrategy } from '../auth/jwt.strategy';
import { ApiKeyGuard } from '../common/guards/api-key.guard';
import { ExchangeClient } from './exchange.client';
import { ComparisonUnavailableException } from './exchange.errors';
import { PaymentComparisonEnabledGuard } from './guards/payment-comparison-enabled.guard';
import { PaymentComparisonController } from './payment-comparison.controller';
import {
  isPaymentComparisonEnabled,
  resolveExchangeClientSettings,
} from './payment-comparison.config';
import { PaymentComparisonService } from './payment-comparison.service';

const TEST_API_KEY = 'hardening-test-api-key';
const TEST_JWT_SECRET = randomBytes(24).toString('hex');

function configFrom(map: Record<string, unknown>): ConfigService {
  return {
    get: (key: string, defaultValue?: unknown) =>
      key in map ? map[key] : defaultValue,
  } as ConfigService;
}

describe('Payment comparison flags (S17)', () => {
  it('test_s17_payment_comparison_defaults_off_and_missing_exchange_fails_closed', async () => {
    const previous = process.env.PAYMENT_COMPARISON_ENABLED;
    delete process.env.PAYMENT_COMPARISON_ENABLED;

    expect(isPaymentComparisonEnabled(configFrom({}))).toBe(false);
    expect(
      isPaymentComparisonEnabled(
        configFrom({ PAYMENT_COMPARISON_ENABLED: 'false' }),
      ),
    ).toBe(false);

    expect(
      resolveExchangeClientSettings(
        configFrom({
          PAYMENT_COMPARISON_ENABLED: 'true',
          EXCHANGE_API_URL: '',
          EXCHANGE_SERVICE_KEY: 'k',
        }),
      ),
    ).toBeNull();
    expect(
      resolveExchangeClientSettings(
        configFrom({
          PAYMENT_COMPARISON_ENABLED: 'true',
          EXCHANGE_API_URL: 'http://exchange.test',
          EXCHANGE_SERVICE_KEY: '  ',
        }),
      ),
    ).toBeNull();

    const client = new ExchangeClient(
      { post: jest.fn() } as unknown as HttpService,
      configFrom({
        PAYMENT_COMPARISON_ENABLED: 'true',
        EXCHANGE_API_URL: '',
        EXCHANGE_SERVICE_KEY: '',
      }),
    );
    await expect(
      client.postComparacion('u1', { metodos: ['bs'] }),
    ).rejects.toBeInstanceOf(ComparisonUnavailableException);

    if (previous === undefined) {
      delete process.env.PAYMENT_COMPARISON_ENABLED;
    } else {
      process.env.PAYMENT_COMPARISON_ENABLED = previous;
    }
  });

  it('S17 con flag apagado las rutas /api/me/comparisons responden 404', async () => {
    process.env.SECRET_API_KEY = TEST_API_KEY;
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    delete process.env.PAYMENT_COMPARISON_ENABLED;

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        PassportModule.register({ defaultStrategy: 'jwt' }),
      ],
      controllers: [PaymentComparisonController],
      providers: [
        PaymentComparisonEnabledGuard,
        JwtStrategy,
        JwtAuthGuard,
        ApiKeyGuard,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        {
          provide: PaymentComparisonService,
          useValue: { listPending: jest.fn() },
        },
      ],
    }).compile();

    const app: INestApplication = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    await app.init();

    const token = jwt.sign({ sub: 'u1', email: 'u@test.com' }, TEST_JWT_SECRET);
    const actual = await request(app.getHttpServer())
      .get('/api/me/comparisons')
      .set('Authorization', `Bearer ${token}`)
      .set('X-API-KEY', TEST_API_KEY);

    expect(actual.status).toBe(404);
    await app.close();
  });
});
