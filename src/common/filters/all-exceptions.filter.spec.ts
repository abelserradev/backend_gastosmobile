import { HttpException, HttpStatus } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { ArgumentsHost } from '@nestjs/common';
import {
  AllExceptionsFilter,
  THROTTLE_LIMIT_MESSAGE_ES,
} from './all-exceptions.filter';
import type { AuditService } from '../../audit/audit.service';

describe('AllExceptionsFilter', () => {
  const prevFrontend = process.env.FRONTEND_URL;
  const prevNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevFrontend === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = prevFrontend;
    }
  });

  function buildHost(opts: {
    origin?: string;
    json: jest.Mock;
    setHeader: jest.Mock;
  }): ArgumentsHost {
    const req = {
      method: 'POST',
      url: '/api/auth/forgot-password',
      headers: { origin: opts.origin },
    };
    const res = {
      status: jest.fn().mockReturnThis(),
      json: opts.json,
      setHeader: opts.setHeader,
    };
    return {
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: () => res,
      }),
    } as unknown as ArgumentsHost;
  }

  it('normaliza ThrottlerException a mensaje en español y aplica CORS', () => {
    process.env.FRONTEND_URL = 'https://app.example';
    process.env.NODE_ENV = 'production';
    const json = jest.fn();
    const setHeader = jest.fn();
    const filter = new AllExceptionsFilter({
      logBackend: jest.fn(),
      recordDomainEvent: jest.fn(),
    } as unknown as AuditService);

    filter.catch(
      new ThrottlerException('ThrottlerException: Too Many Requests'),
      buildHost({
        origin: 'https://app.example',
        json,
        setHeader,
      }),
    );

    expect(setHeader).toHaveBeenCalledWith(
      'Access-Control-Allow-Origin',
      'https://app.example',
    );
    expect(json).toHaveBeenCalledWith({
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      message: THROTTLE_LIMIT_MESSAGE_ES,
      error: 'Too Many Requests',
    });
  });

  it('expone el cuerpo de HttpException y CORS cuando el Origin está permitido', () => {
    process.env.FRONTEND_URL = 'https://app.example';
    const json = jest.fn();
    const setHeader = jest.fn();
    const filter = new AllExceptionsFilter({
      logBackend: jest.fn(),
      recordDomainEvent: jest.fn(),
    } as unknown as AuditService);

    filter.catch(
      new HttpException(
        { statusCode: 502, message: 'No se pudo enviar el correo' },
        502,
      ),
      buildHost({
        origin: 'https://app.example',
        json,
        setHeader,
      }),
    );

    expect(setHeader).toHaveBeenCalledWith(
      'Access-Control-Allow-Origin',
      'https://app.example',
    );
    expect(json).toHaveBeenCalledWith({
      statusCode: 502,
      message: 'No se pudo enviar el correo',
    });
  });
});
