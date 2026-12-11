// Public license-server endpoints for client installers and agents (docs/05 §4, 07 §5): no
// session or CSRF — the activation key and the agent's signature are the credentials. Rate
// limited per IP. Not behind the vendor IP allowlist (clients are everywhere).
import { AppError } from '@nexus/contracts';
import {
  ActivateRequestSchema,
  ActivateResponseSchema,
  AGENT_SIGNATURE_HEADER,
  canonicalJson,
  HeartbeatRequestSchema,
  verifyDetached,
} from '@nexus/licensing';
import type { CounterStore } from '@nexus/server-kit';
import express, { Router } from 'express';
import { z } from 'zod';

import type { LicenseService } from '../licensing/service.js';
import { validated } from '../middleware/validate.js';
import type { StudioService } from '../studio/service.js';

export function agentRoutes(
  licenses: LicenseService,
  counters: CounterStore,
  studio?: StudioService,
  perMinute = 30,
): Router {
  const r = Router();
  r.use(express.json({ limit: '64kb' }));
  r.use(async (req, res, next) => {
    const state = await counters.hit(`cp:agent:${req.ip ?? 'unknown'}`, 60);
    if (state.count > perMinute) {
      res.set('Retry-After', String(state.ttlSeconds || 60));
      throw new AppError('RATE_LIMITED', 'Too many requests');
    }
    next();
  });

  r.post(
    '/activate',
    validated({ body: ActivateRequestSchema }, async ({ body }, req, res) => {
      res.json(ActivateResponseSchema.parse(await licenses.activate(body, req.ip ?? null)));
    }),
  );

  r.post(
    '/heartbeat',
    validated({ body: HeartbeatRequestSchema }, async ({ body }, req, res) => {
      const signature = req.get(AGENT_SIGNATURE_HEADER);
      if (!signature) throw new AppError('UNAUTHENTICATED', `Missing ${AGENT_SIGNATURE_HEADER}`);
      res.json(
        z
          .object({ answer: z.string() })
          .parse(await licenses.heartbeat(body, signature, req.ip ?? null)),
      );
    }),
  );

  // ------------------------------------------------ config packages (P3-12/P3-13)
  if (studio) {
    const Params = z.object({ instanceId: z.uuid() });
    r.get(
      '/packages/:instanceId/latest',
      validated(
        { params: Params, query: z.object({ after: z.coerce.number().int().min(0).default(0) }) },
        async ({ params, query }, req, res) => {
          const lid = req.get('X-Agent-Lid') ?? '';
          const ts = req.get('X-Agent-Ts') ?? '';
          const nonce = req.get('X-Agent-Nonce') ?? '';
          const signature = req.get(AGENT_SIGNATURE_HEADER) ?? '';
          const agentKey = await licenses.agentKeyFor(params.instanceId, lid);
          const proof = canonicalJson({ method: 'GET', path: req.originalUrl, lid, ts, nonce });
          const fresh = Math.abs(Date.parse(ts) - licenses.clock().getTime()) <= 15 * 60_000;
          if (!agentKey || !fresh || !verifyDetached(proof, signature, agentKey))
            throw new AppError('UNAUTHENTICATED', 'The agent signature is not valid');
          const pkg = await studio.packageFor(params.instanceId, query.after);
          if (!pkg) {
            res.status(204).end();
            return;
          }
          res.json(pkg);
        },
      ),
    );
    r.post(
      '/packages/:instanceId/status',
      validated(
        {
          params: Params,
          body: z.object({
            lid: z.string(),
            version: z.number().int().min(1),
            status: z.enum(['applied', 'failed']),
            error: z.string().max(2000).optional(),
            nonce: z.string(),
            ts: z.iso.datetime(),
          }),
        },
        async ({ params, body }, req, res) => {
          const agentKey = await licenses.agentKeyFor(params.instanceId, body.lid);
          if (
            !agentKey ||
            !verifyDetached(canonicalJson(body), req.get(AGENT_SIGNATURE_HEADER) ?? '', agentKey)
          )
            throw new AppError('UNAUTHENTICATED', 'The agent signature is not valid');
          await studio.reportStatus(params.instanceId, body, req.ip ?? null);
          res.status(204).end();
        },
      ),
    );
  }

  return r;
}
