// Public license-server endpoints for client installers and agents (docs/05 §4, 07 §5): no
// session or CSRF — the activation key and the agent's signature are the credentials. Rate
// limited per IP. Not behind the vendor IP allowlist (clients are everywhere).
import { AppError } from '@nexus/contracts';
import {
  ActivateRequestSchema,
  ActivateResponseSchema,
  AGENT_SIGNATURE_HEADER,
  HeartbeatRequestSchema,
} from '@nexus/licensing';
import type { CounterStore } from '@nexus/server-kit';
import express, { Router } from 'express';
import { z } from 'zod';

import type { LicenseService } from '../licensing/service.js';
import { validated } from '../middleware/validate.js';

export function agentRoutes(
  licenses: LicenseService,
  counters: CounterStore,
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

  return r;
}
