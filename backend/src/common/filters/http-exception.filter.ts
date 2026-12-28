import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { Request, Response } from 'express';
import { Role } from '../enums';

/** Words that only make sense to whoever runs the server. */
const SETUP_HINT = /\.env\b|_KEY\b|_TOKEN\b|_SECRET\b|GOOGLE_CLIENT|start\.bat|vf serve|engine\/|backend\/|Google Cloud project/;

/** Postgres codes for a value it cannot store: broken text, too long, out of range, failed check, bad format. */
const BAD_VALUE = new Set(['22021', '22001', '22003', '22007', '22008', '22P02', '22P05', '23514']);

/** What Express's own body reader throws, for example for a body that is too large. */
function bodyReaderStatus(e: unknown): number | null {
  const { status, expose } = (e ?? {}) as { status?: unknown; expose?: unknown };
  return expose === true && typeof status === 'number' && status >= 400 && status < 500 ? status : null;
}

/**
 * One error shape for every response:
 * { statusCode, error, message, details?, path, timestamp }
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Something went wrong on the server.';
    let details: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object') {
        const m = (body as { message?: unknown }).message;
        if (Array.isArray(m)) {
          message = 'Validation failed.';
          details = m;
        } else if (typeof m === 'string') {
          message = m;
        }
        const wait = (body as { details?: { retryAfterSec?: unknown } }).details?.retryAfterSec;
        if (typeof wait === 'number') res.setHeader('Retry-After', String(wait));
        if ((body as { details?: unknown }).details) details = (body as { details?: unknown }).details;
      }
    } else if (exception instanceof QueryFailedError) {
      const code = (exception as QueryFailedError & { code?: string }).code;
      if (code === '23505') {
        status = HttpStatus.CONFLICT;
        message = 'A record with these values already exists.';
      } else if (code === '23503') {
        status = HttpStatus.CONFLICT;
        message = 'This record is linked to other records.';
      } else if (code && BAD_VALUE.has(code)) {
        status = HttpStatus.BAD_REQUEST;
        message = 'One of the values cannot be saved. Check it and try again.';
      } else {
        this.logger.error(exception.message);
      }
    } else if (bodyReaderStatus(exception)) {
      status = bodyReaderStatus(exception)!;
      message = status === 413 ? 'That is too much to send at once.' : 'The request could not be read.';
    } else {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }

    // Set-up hints (keys, .env files, start.bat) are for the admin. Everyone else gets a plain sentence,
    // and the full text goes to the server log.
    const role = (req as Request & { user?: { role?: string } }).user?.role;
    if (role !== Role.ADMIN && SETUP_HINT.test(message)) {
      this.logger.warn(`Shown to the user as a plain message: ${message}`);
      message =
        status === HttpStatus.SERVICE_UNAVAILABLE
          ? 'This service is busy right now. Your work is saved; try again in a minute.'
          : 'This part of Vidzzora is not ready yet. Your work is saved. Please try again later, or tell the site admin.';
    }

    res.status(status).json({
      statusCode: status,
      error: HttpStatus[status] ?? 'ERROR',
      message,
      ...(details ? { details } : {}),
      // Without the part after "?": picture and video links carry a token there.
      path: req.path,
      timestamp: new Date().toISOString(),
    });
  }
}
