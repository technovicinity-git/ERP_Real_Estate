// CRM action endpoints (07 §4 "CRM", P5-05). Lead CRUD, activities and site visits go through the
// generic `/e/:entity` API; these are lead conversion, capture keys and the public web capture
// endpoint (API key in `X-Api-Key`, no session, rate-limited per IP and per key).
import {
  AppError,
  ConvertLeadResponseSchema,
  CreateCaptureKeyRequestSchema,
  CreateCaptureKeyResponseSchema,
  LeadCaptureRequestSchema,
  LeadCaptureResponseSchema,
} from '@nexus/contracts';
import type { RepoContext, Transaction } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

import type { CrmService } from './service.js';

/** erp-api's plumbing (structural; the same shape the other modules use). */
export interface RouteKit {
  requirePermission(key: string): RequestHandler;
  validated<B extends z.ZodType, P extends z.ZodType>(
    schemas: { body?: B; params?: P },
    handler: (
      input: { body: z.infer<B>; params: z.infer<P> },
      req: Request,
      res: Response,
    ) => Promise<void>,
  ): RequestHandler;
  transaction<T>(
    req: Request,
    permission: string | null,
    fn: (repo: RepoContext) => Promise<T>,
  ): Promise<T>;
}

/** Plumbing of the public (sessionless) endpoints. */
export interface PublicKit {
  /** A transaction as the app role with the instance tenant set (RLS). */
  inTenant<T>(fn: (tx: Transaction, tenantId: string) => Promise<T>): Promise<T>;
  /** Counts a hit in a fixed window; returns the count so far. */
  hit(key: string, windowSeconds: number): Promise<number>;
  /** Client IP (trust-proxy aware), user agent and request id, for limits and the audit. */
  meta(req: Request): { ip: string; userAgent: string | null; requestId: string | null };
}

const Id = z.object({ id: z.uuid() });
/** Enquiries per minute: per client IP and per key. */
export const CAPTURE_LIMITS = { perIp: 10, perKey: 120 } as const;

export function crmRoutes(service: CrmService, kit: RouteKit): Router {
  const r = Router();

  r.post(
    '/crm/leads/:id/convert',
    kit.requirePermission('crm.lead.convert'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'crm.lead.convert', (repo) =>
        service.convert(repo, params.id),
      );
      res.json(ConvertLeadResponseSchema.parse(out));
    }),
  );

  r.post(
    '/crm/capture-keys',
    kit.requirePermission('crm.capture_key.create'),
    kit.validated({ body: CreateCaptureKeyRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'crm.capture_key.create', (repo) =>
        service.createCaptureKey(repo, body),
      );
      res.status(201).json(CreateCaptureKeyResponseSchema.parse(out));
    }),
  );

  return r;
}

/** Mounted under `/api/v1/public` (before session auth and CSRF). */
export function crmPublicRoutes(service: CrmService, kit: PublicKit): Router {
  const r = Router();
  r.post('/crm/leads', async (req, res) => {
    const meta = kit.meta(req);
    const ip = meta.ip;
    if ((await kit.hit(`rl:crm-capture:ip:${ip}`, 60)) > CAPTURE_LIMITS.perIp) {
      res.setHeader('Retry-After', '60');
      throw new AppError('RATE_LIMITED', 'Too many enquiries; try again in a minute');
    }
    const raw = req.get('x-api-key') ?? '';
    const body = LeadCaptureRequestSchema.safeParse(req.body);
    const out = await kit.inTenant(async (tx, tenantId) => {
      const key = await service.keyFor(tx, raw);
      if (!key) throw new AppError('UNAUTHENTICATED', 'Unknown or inactive API key');
      if ((await kit.hit(`rl:crm-capture:key:${key.id}`, 60)) > CAPTURE_LIMITS.perKey)
        throw new AppError('RATE_LIMITED', 'Too many enquiries; try again in a minute');
      if (!body.success)
        throw new AppError('VALIDATION_FAILED', 'Check the enquiry', {
          details: body.error.issues.map((i) => ({
            path: i.path.join('.'),
            code: 'invalid',
            message: i.message,
          })),
        });
      const repo: RepoContext = {
        tx,
        tenantId,
        companyId: key.companyId,
        companyIds: [key.companyId],
        userId: null,
        meta,
      };
      return service.capture(repo, key, body.data);
    });
    res.status(out.duplicate ? 200 : 201).json(LeadCaptureResponseSchema.parse(out));
  });
  return r;
}
