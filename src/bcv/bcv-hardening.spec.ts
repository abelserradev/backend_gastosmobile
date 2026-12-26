import { HttpService } from '@nestjs/axios';
import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { of, throwError } from 'rxjs';
import { CacheService } from '../common/cache/cache.service';
import { parseYmdToUtcNoon } from '../common/utils/caracas-date';
import { CacheModule } from '../common/cache/cache.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { BcvModule } from './bcv.module';
import { BcvRateService } from './bcv-rate.service';

const AHORA = new Date('2026-10-21T14:00:00.000Z');
const HOY = '2026-10-21';
const AYER = '2026-10-20';

function filaTasa(ymd: string, ves: string) {
  return {
    id: `row-${ymd}`,
    rateDate: parseYmdToUtcNoon(ymd),
    vesPerUsd: new Prisma.Decimal(ves),
    fetchedAt: AHORA,
  };
}

function crearCacheFalsa() {
  const datos = new Map<string, unknown>();
  const vence = new Map<string, number>();
  return {
    datos,
    get: jest.fn((key: string) => {
      const expiraEn = vence.get(key);
      if (expiraEn !== undefined && Date.now() >= expiraEn) {
        datos.delete(key);
        vence.delete(key);
      }
      return Promise.resolve(datos.get(key) ?? null);
    }),
    set: jest.fn((key: string, value: unknown, ttlMs: number) => {
      datos.set(key, value);
      vence.set(key, Date.now() + ttlMs);
      return Promise.resolve();
    }),
    del: jest.fn((key: string) => {
      datos.delete(key);
      return Promise.resolve();
    }),
  };
}

describe('BCV hardening (S15–S16)', () => {
  it('test_s15_dolarapi_http_timeout_is_less_than_15000', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        PrismaModule,
        CacheModule,
        BcvModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue({ bcVOfficialRate: {} })
      .overrideProvider(CacheService)
      .useValue({})
      .compile();

    const http = moduleRef.get(HttpService);
    const timeout = http.axiosRef.defaults.timeout;
    expect(timeout).toBeDefined();
    expect(timeout).toBeLessThan(15000);
    expect(timeout).toBe(5000);
    await moduleRef.close();
  });

  describe('fallback tras timeout de DolarAPI', () => {
    let service: BcvRateService;
    let cache: ReturnType<typeof crearCacheFalsa>;
    const http = { get: jest.fn() };
    const prisma = {
      bcVOfficialRate: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        upsert: jest.fn(),
      },
    };

    beforeEach(() => {
      jest.useFakeTimers({
        now: AHORA,
        doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
      });
      jest.clearAllMocks();
      cache = crearCacheFalsa();
      prisma.bcVOfficialRate.findUnique.mockResolvedValue(null);
      prisma.bcVOfficialRate.findFirst.mockResolvedValue(null);
      prisma.bcVOfficialRate.upsert.mockResolvedValue(undefined);
      service = new BcvRateService(
        http as never,
        prisma as never,
        cache as never,
      );
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('test_s16_dolarapi_timeout_still_falls_back_to_last_known_rate', async () => {
      const timeoutErr = Object.assign(
        new Error('timeout of 5000ms exceeded'),
        {
          code: 'ECONNABORTED',
        },
      );
      http.get.mockReturnValue(throwError(() => timeoutErr));
      prisma.bcVOfficialRate.findFirst.mockResolvedValue(filaTasa(AYER, '209'));

      const actual = await service.getVesPerUsdForCalendarDay(HOY);

      expect(actual.usedFallback).toBe(true);
      expect(actual.vesPerUsd.toString()).toBe('209');
      expect(cache.datos.has(`bcv:day:${HOY}`)).toBe(false);

      const latest = await service.getLatestVesPerUsdPreferToday();
      expect(latest.usedFallback).toBe(true);
    });

    it('S16 sin tasa conocida conserva el 503 existente', async () => {
      http.get.mockReturnValue(throwError(() => new Error('timeout')));

      await expect(
        service.getLatestVesPerUsdPreferToday(),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(service.getLatestVesPerUsdPreferToday()).rejects.toThrow(
        'Sin tasas en caché ni conexión para cotización oficial',
      );
    });

    it('S16 fetch vivo sigue persistiendo cuando DolarAPI responde', async () => {
      http.get.mockReturnValue(of({ data: { promedio: 212.25 } }));
      const actual = await service.getVesPerUsdForCalendarDay(HOY);
      expect(actual.usedFallback).toBe(false);
    });
  });
});
