// Token server of our image registry (docs/10 §6, P9-04): the Distribution registry sends
// `docker pull`/`push` clients here (its `auth.token.realm`). Public like the agent endpoints —
// the Basic credentials are the pull/publisher token — and rate limited per IP.
import { AppError } from '@nexus/contracts';
import type { CounterStore } from '@nexus/server-kit';
import express, { type Request, type Response, Router } from 'express';
import { z } from 'zod';

import type { RegistryTokenService } from '../registry/service.js';

const Query = z.object({
  service: z.string().max(200).optional(),
  scope: z
    .union([z.string().max(500), z.array(z.string().max(500)).max(20)])
    .optional()
    .transform((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v])),
});

const OAuthForm = z.object({
  grant_type: z.literal('password'),
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(200),
  service: z.string().max(200).optional(),
  scope: z.string().max(4000).default(''),
});

export function registryTokenRoutes(
  registry: RegistryTokenService,
  counters: CounterStore,
  perMinute = 60,
): Router {
  const r = Router();
  const limit = async (req: Request, res: Response) => {
    const state = await counters.hit(`cp:registry:${req.ip ?? 'unknown'}`, 60);
    if (state.count > perMinute) {
      res.set('Retry-After', String(state.ttlSeconds || 60));
      throw new AppError('RATE_LIMITED', 'Too many requests');
    }
  };
  const answer = async (
    res: Response,
    authorization: string | undefined,
    query: { service?: string | undefined; scope: string[] },
  ) => {
    try {
      res.json(await registry.grant(authorization, query));
    } catch (err) {
      // Docker clients retry with credentials when they see a Basic challenge.
      if (err instanceof AppError && err.code === 'UNAUTHENTICATED')
        res.set('WWW-Authenticate', 'Basic realm="Nexus registry"');
      throw err;
    }
  };

  // Token spec: GET with Basic credentials.
  r.get('/registry/token', async (req, res) => {
    await limit(req, res);
    const query = Query.safeParse(req.query);
    if (!query.success) throw new AppError('BAD_REQUEST', 'Bad registry token request');
    await answer(res, req.get('authorization'), query.data);
  });

  // OAuth2 form (what docker/containerd send first when they have credentials).
  r.post(
    '/registry/token',
    express.urlencoded({ extended: false, limit: '8kb' }),
    async (req, res) => {
      await limit(req, res);
      const form = OAuthForm.safeParse(req.body);
      if (!form.success) throw new AppError('BAD_REQUEST', 'Bad registry token request');
      const { username, password, service, scope } = form.data;
      const basic = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
      await answer(res, basic, { service, scope: scope.split(' ').filter(Boolean) });
    },
  );
  return r;
}
