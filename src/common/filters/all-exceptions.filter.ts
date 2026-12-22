import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuditService } from '../../audit/audit.service';
import type { AuthUserPayload } from '../types/auth-user.payload';
import { AuditEventTypes } from '../../audit/audit.types';
import { extractAuditContext } from '../../audit/request-context.util';
import { applyCorsHeaders } from '../bootstrap/cors-options';

/** Mensaje estable para 429 (auth/forgot-password y resto de rutas con throttle). */
export const THROTTLE_LIMIT_MESSAGE_ES =
  'Has enviado demasiadas solicitudes. Espera un momento e inténtalo de nuevo.';

/**
 * No filtrar detalles de errores no HTTP en producción (menos superficie para reconnaissance).
 * Además, registra errores no controlados en la tabla de auditoría para diagnóstico.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly audit: AuditService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { user?: AuthUserPayload }>();
    const isProd = process.env.NODE_ENV === 'production';
    const originHeader = req.headers.origin;
    const requestOrigin =
      typeof originHeader === 'string' ? originHeader : undefined;

    // Defensa ante respuestas de error sin ACAO (proxy/filtro que cortó cors()).
    applyCorsHeaders(res, requestOrigin);

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      res.status(status).json(this.normalizeHttpBody(exception, status));
      return;
    }

    const err =
      exception instanceof Error ? exception : new Error(String(exception));
    this.logger.error(`${req.method} ${req.url} — ${err.message}`, err.stack);

    const auditCtx = extractAuditContext(req);

    void this.audit
      .logBackend({
        level: 'error',
        message: err.message,
        requestId: auditCtx.requestId,
        userId: req.user?.userId,
        context: {
          path: req.url,
          method: req.method,
          stack: isProd ? undefined : err.stack,
          channel: auditCtx.channel,
          ip: auditCtx.ip,
        },
      })
      .catch(() => {
        // Fail-open: si audit también falla, ya loggueamos arriba.
      });

    void this.audit
      .recordDomainEvent({
        stream: 'error',
        eventType: AuditEventTypes.error.unhandled,
        userId: req.user?.userId,
        payload: {
          path: req.url,
          method: req.method,
          message: err.message,
          channel: auditCtx.channel,
        },
      })
      .catch(() => {
        // Fail-open.
      });

    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: isProd ? 'Error interno del servidor' : err.message,
    });
  }

  /**
   * ThrottlerException por defecto es inglés; unificamos el cuerpo para el FE.
   * TODO: si Nest expone i18n de throttle por ruta, mover el copy al decorador.
   */
  private normalizeHttpBody(
    exception: HttpException,
    status: number,
  ): string | object {
    const isThrottle =
      exception instanceof ThrottlerException ||
      status === (HttpStatus.TOO_MANY_REQUESTS as number);
    if (isThrottle) {
      return {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: THROTTLE_LIMIT_MESSAGE_ES,
        error: 'Too Many Requests',
      };
    }
    return exception.getResponse();
  }
}
