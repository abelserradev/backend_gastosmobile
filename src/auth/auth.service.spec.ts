import {
  BadGatewayException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import {
  AUTH_ERROR_ACCOUNT_LOCKED,
  MAX_FAILED_LOGIN_ATTEMPTS,
} from './auth.constants';
import { AuthCookieService } from './auth-cookie.service';
import { FirebaseAdminService } from './firebase-admin.service';
import { ResendEmailService } from '../email/resend-email.service';
import { AuditService } from '../audit/audit.service';
import { AppDistributionService } from './app-distribution.service';

const auditMock = {
  logBackend: jest.fn().mockResolvedValue(undefined),
  recordDomainEvent: jest.fn().mockResolvedValue(undefined),
} as unknown as AuditService;

const auditCtxMock = {
  requestId: 'req-test',
  ip: '127.0.0.1',
  userAgent: 'jest',
  channel: 'web' as const,
};

describe('AuthService login lockout', () => {
  const resMock = {} as import('express').Response;
  let service: AuthService;
  let prisma: {
    user: {
      findUnique: jest.Mock;
      update: jest.Mock;
    };
  };

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
    };
    service = new AuthService(
      prisma as never,
      { sign: jest.fn() } as unknown as JwtService,
      { setAccessJwt: jest.fn() } as unknown as AuthCookieService,
      {} as FirebaseAdminService,
      {
        isConfigured: jest.fn().mockReturnValue(false),
      } as unknown as ResendEmailService,
      {} as never,
      auditMock,
    );
  });

  it('should reject login when account is already locked', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'a@test.com',
      passwordHash: 'hash',
      name: 'A',
      failedLoginAttempts: 4,
      lockedAt: new Date(),
    });
    await expect(
      service.login(
        { email: 'a@test.com', password: 'x' },
        resMock,
        auditCtxMock,
      ),
    ).rejects.toMatchObject({
      response: { code: AUTH_ERROR_ACCOUNT_LOCKED },
    });
  });

  it('should lock account on the fourth failed password attempt', async () => {
    const hash = await bcrypt.hash('correct', 10);
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'a@test.com',
      passwordHash: hash,
      name: 'A',
      failedLoginAttempts: 3,
      lockedAt: null,
    });
    prisma.user.update
      .mockResolvedValueOnce({
        id: 'u1',
        failedLoginAttempts: MAX_FAILED_LOGIN_ATTEMPTS,
        lockedAt: null,
      })
      .mockResolvedValueOnce({ id: 'u1', lockedAt: new Date() });
    await expect(
      service.login(
        { email: 'a@test.com', password: 'wrong' },
        resMock,
        auditCtxMock,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.user.update).toHaveBeenCalledTimes(2);
  });

  it('should reset failed attempts after successful login', async () => {
    const hash = await bcrypt.hash('secret', 10);
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'a@test.com',
      passwordHash: hash,
      name: 'A',
      failedLoginAttempts: 2,
      lockedAt: null,
    });
    prisma.user.update.mockResolvedValue({});
    await service.login(
      { email: 'a@test.com', password: 'secret' },
      resMock,
      auditCtxMock,
    );
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { failedLoginAttempts: 0 },
    });
  });

  it('should not increment attempts when user does not exist', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(
      service.login(
        { email: 'ghost@test.com', password: 'x' },
        resMock,
        auditCtxMock,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});

describe('AuthService requestPasswordReset', () => {
  let service: AuthService;
  let prisma: {
    user: { findUnique: jest.Mock };
    passwordResetToken: {
      deleteMany: jest.Mock;
      create: jest.Mock;
      delete: jest.Mock;
    };
  };
  let resendEmail: {
    isConfigured: jest.Mock;
    buildPasswordResetUrl: jest.Mock;
    sendPasswordResetEmail: jest.Mock;
    sendPasswordCreationEmail: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      user: { findUnique: jest.fn() },
      passwordResetToken: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({}),
      },
    };
    resendEmail = {
      isConfigured: jest.fn().mockReturnValue(true),
      buildPasswordResetUrl: jest
        .fn()
        .mockReturnValue('https://app.example/reset?t=x'),
      sendPasswordResetEmail: jest.fn().mockResolvedValue(undefined),
      sendPasswordCreationEmail: jest.fn().mockResolvedValue(undefined),
    };
    service = new AuthService(
      prisma as never,
      { sign: jest.fn() } as unknown as JwtService,
      { setAccessJwt: jest.fn() } as unknown as AuthCookieService,
      {} as FirebaseAdminService,
      resendEmail as unknown as ResendEmailService,
      {} as AppDistributionService,
      auditMock,
    );
  });

  it('devuelve { ok: true } en happy path con usuario y correo enviado', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'a@test.com',
      passwordHash: 'hash',
    });
    const actual = await service.requestPasswordReset({
      email: 'a@test.com',
    });
    expect(actual).toEqual({ ok: true });
    expect(resendEmail.sendPasswordResetEmail).toHaveBeenCalled();
  });

  it('devuelve { ok: true } genérico si el correo no está registrado', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(
      service.requestPasswordReset({ email: 'ghost@test.com' }),
    ).resolves.toEqual({ ok: true });
    expect(prisma.passwordResetToken.create).not.toHaveBeenCalled();
  });

  it('reexpone BadGatewayException de Resend con mensaje controlado', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'a@test.com',
      passwordHash: 'hash',
    });
    resendEmail.sendPasswordResetEmail.mockRejectedValue(
      new BadGatewayException(
        'No se pudo enviar el correo; intenta de nuevo más tarde',
      ),
    );
    await expect(
      service.requestPasswordReset({ email: 'a@test.com' }),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(prisma.passwordResetToken.delete).toHaveBeenCalled();
  });

  it('convierte fallos inesperados del proveedor en 503 en español', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'a@test.com',
      passwordHash: 'hash',
    });
    resendEmail.sendPasswordResetEmail.mockRejectedValue(
      new Error('socket hang up'),
    );
    await expect(
      service.requestPasswordReset({ email: 'a@test.com' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
