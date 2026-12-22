import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { envValidationSchema } from './config/env.validation';
import { CacheModule } from './common/cache/cache.module';
import { GastosThrottlerStorage } from './common/cache/gastos-throttler.storage';
import { GuardsModule } from './common/guards/guards.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { BcvModule } from './bcv/bcv.module';
import { MeModule } from './me/me.module';
import { OcrModule } from './ocr/ocr.module';
import { PrismaModule } from './prisma/prisma.module';
import { InventoryModule } from './inventory/inventory.module';
import { ProfileCollaboratorsModule } from './profile-collaborators/profile-collaborators.module';
import { TelegramModule } from './telegram/telegram.module';
import { ChatModule } from './chat/chat.module';
import { PaymentComparisonModule } from './payment-comparison/payment-comparison.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath:
        process.env.NODE_ENV === 'production'
          ? ['.env']
          : ['.env.development.local', '.env'],
      validationSchema: envValidationSchema,
      validationOptions: {
        abortEarly: false,
        allowUnknown: true,
      },
    }),
    ThrottlerModule.forRootAsync({
      imports: [CacheModule],
      inject: [GastosThrottlerStorage],
      useFactory: (storage: GastosThrottlerStorage) => ({
        throttlers: [
          {
            name: 'default',
            ttl: 60000,
            limit: 100,
          },
        ],
        storage,
        // Evita el "ThrottlerException: Too Many Requests" crudo en forgot-password y login.
        errorMessage:
          'Has enviado demasiadas solicitudes. Espera un momento e inténtalo de nuevo.',
      }),
    }),
    CacheModule,
    GuardsModule,
    AuditModule,
    PrismaModule,
    AuthModule,
    MeModule,
    InventoryModule,
    ProfileCollaboratorsModule,
    BcvModule,
    OcrModule,
    TelegramModule,
    ChatModule,
    PaymentComparisonModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
