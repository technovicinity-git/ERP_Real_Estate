// Request id for logs, error bodies and support (07 §2 `requestId`, 02 §9).
import { newId } from '@nexus/db';
import type { RequestHandler } from 'express';

export const REQUEST_ID_HEADER = 'X-Request-Id';

/** Incoming ids (e.g. from the reverse proxy) are reused only if they look safe to log. */
const SAFE_INCOMING_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function generateRequestId(): string {
  return `req_${newId().replace(/-/g, '')}`;
}

export function requestId(): RequestHandler {
  return (req, res, next) => {
    const incoming = req.get(REQUEST_ID_HEADER);
    req.requestId = incoming && SAFE_INCOMING_ID.test(incoming) ? incoming : generateRequestId();
    res.setHeader(REQUEST_ID_HEADER, req.requestId);
    next();
  };
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by `requestId()` before anything else runs. */
      requestId: string;
    }
  }
}
