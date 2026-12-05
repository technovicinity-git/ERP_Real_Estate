// Access log: one line per request, with the request id, status and duration.
import './request-id.js';

import type { Request } from 'express';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';

import { HEALTH_PATHS } from './health.js';

export function httpLogger(logger: Logger) {
  return pinoHttp({
    logger,
    genReqId: (req) => (req as Request).requestId,
    customAttributeKeys: { reqId: 'requestId' },
    // req.log (→ ctx.log) binds only `requestId`, not the whole request on every line.
    quietReqLogger: true,
    // Health probes run every few seconds; keep them out of the log.
    autoLogging: { ignore: (req) => HEALTH_PATHS.has(req.url ?? '') },
    customLogLevel: (_req, res, error) =>
      error || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
    // The error handler logs failures (with stack); the access line only needs the summary.
    customErrorObject: (_req, _res, _error, value: Record<string, unknown>) => value,
  });
}
