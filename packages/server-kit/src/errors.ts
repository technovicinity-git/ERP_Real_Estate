// 404 and the global error handler (docs/07 §2, docs/11 §1: "global handler maps to HTTP").
import './request-id.js';

import { AppError, isAppError, toErrorResponse } from '@nexus/contracts';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';

export function notFound(): RequestHandler {
  return () => {
    throw new AppError('NOT_FOUND', 'Route not found');
  };
}

/** Errors raised by express.json() (body-parser) carry a string `type`. */
function bodyParserErrorType(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const { type, status } = error as { type?: unknown; status?: unknown };
  return typeof type === 'string' && typeof status === 'number' && status < 500 ? type : null;
}

/** Maps anything thrown to an AppError. Unknown errors become INTERNAL. */
export function toAppError(error: unknown): AppError {
  if (isAppError(error)) return error;
  if (error instanceof ZodError) return AppError.fromZod(error);
  const bodyError = bodyParserErrorType(error);
  if (bodyError === 'entity.parse.failed') {
    return new AppError('BAD_REQUEST', 'Malformed JSON body', { cause: error });
  }
  if (bodyError === 'entity.too.large') {
    return new AppError('BAD_REQUEST', 'Request body too large', { cause: error });
  }
  if (bodyError) return new AppError('BAD_REQUEST', 'Invalid request body', { cause: error });
  return new AppError('INTERNAL', 'Internal server error', { cause: error });
}

export function errorHandler(): ErrorRequestHandler {
  return (error: unknown, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const appError = toAppError(error);
    // Errors may carry response headers, e.g. Retry-After on ACCOUNT_LOCKED (09 §1).
    const headers = (error as { headers?: unknown }).headers;
    if (isAppError(error) && headers && typeof headers === 'object') {
      res.set(headers as Record<string, string>);
    }
    const log = req.log;
    if (appError.status >= 500) {
      // Full detail (stack, original message) goes to the log, never to the client.
      log.error({ err: error, code: appError.code }, 'Unhandled error');
    } else {
      log.warn({ code: appError.code, status: appError.status }, appError.message);
    }
    res.status(appError.status).json(toErrorResponse(appError, req.requestId));
  };
}
