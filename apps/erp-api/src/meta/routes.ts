// Metadata API routes (docs/07 §4.2, P2-08): /meta/* with weak ETags (304 when the metadata
// version, the user's permissions and the language are unchanged), personal saved views, and
// the client's settings screen (/admin/settings).
import {
  CreateSavedViewRequestSchema,
  EntityKeyParam,
  MetaBootstrapResponseSchema,
  MetaEntityResponseSchema,
  MetaFormQuerySchema,
  MetaFormResponseSchema,
  MetaTranslationsResponseSchema,
  MetaViewsResponseSchema,
  SavedViewResponseSchema,
  SettingsResponseSchema,
  UpdateSavedViewRequestSchema,
  UpdateSettingRequestSchema,
} from '@nexus/contracts';
import { type Request, type Response, Router } from 'express';
import { z } from 'zod';

import { validated } from '../middleware/validate.js';
import type { SettingsService } from '../settings/settings-service.js';
import type { MetaService } from './service.js';

const EntityParams = z.object({ entity: EntityKeyParam });

/** Sends `body()` unless the client's copy is current (304). */
async function withEtag(
  req: Request,
  res: Response,
  meta: MetaService,
  extra: string,
  body: () => Promise<unknown>,
) {
  const tag = await meta.etag(req, extra);
  res.setHeader('ETag', tag);
  res.setHeader('Cache-Control', 'private, no-cache');
  const sent = req.get('if-none-match');
  if (
    sent &&
    sent
      .split(',')
      .map((s) => s.trim())
      .includes(tag)
  ) {
    res.status(304).end();
    return;
  }
  res.json(await body());
}

export function metaRoutes(meta: MetaService, settings: SettingsService): Router {
  const r = Router();

  r.get('/meta/bootstrap', async (req, res) => {
    await withEtag(req, res, meta, 'bootstrap', async () =>
      MetaBootstrapResponseSchema.parse(await meta.bootstrap(req)),
    );
  });

  r.get(
    '/meta/entities/:entity',
    validated({ params: EntityParams }, async ({ params }, _ctx, req, res) => {
      await withEtag(req, res, meta, `entity:${params.entity}`, async () =>
        MetaEntityResponseSchema.parse(await meta.entity(req, params.entity)),
      );
    }),
  );

  r.get(
    '/meta/forms/:entity',
    validated(
      { params: EntityParams, query: MetaFormQuerySchema },
      async ({ params, query }, _ctx, req, res) => {
        // Record-dependent forms (`when`) can't be cached by metadata version alone.
        const key = `form:${params.entity}:${query.mode}:${query.recordId ?? ''}`;
        const body = async () =>
          MetaFormResponseSchema.parse(
            await meta.form(req, params.entity, query.mode, query.recordId),
          );
        if (query.recordId) res.json(await body());
        else await withEtag(req, res, meta, key, body);
      },
    ),
  );

  r.get(
    '/meta/views/:entity',
    validated({ params: EntityParams }, async ({ params }, _ctx, req, res) => {
      // Saved views change without a metadata change: not ETag-cached.
      res.setHeader('Cache-Control', 'private, no-cache');
      res.json(MetaViewsResponseSchema.parse(await meta.views(req, params.entity)));
    }),
  );

  r.get(
    '/meta/translations/:locale',
    validated(
      { params: z.object({ locale: z.enum(['en', 'bn']) }) },
      async ({ params }, _ctx, req, res) => {
        await withEtag(req, res, meta, `tr:${params.locale}`, async () =>
          MetaTranslationsResponseSchema.parse(await meta.translationsFor(req, params.locale)),
        );
      },
    ),
  );

  r.post(
    '/meta/user-views',
    validated({ body: CreateSavedViewRequestSchema }, async ({ body }, _ctx, req, res) => {
      res
        .status(201)
        .json(SavedViewResponseSchema.parse({ view: await meta.createView(req, body) }));
    }),
  );

  r.put(
    '/meta/user-views/:id',
    validated(
      { params: z.object({ id: z.uuid() }), body: UpdateSavedViewRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        res.json(
          SavedViewResponseSchema.parse({ view: await meta.updateView(req, params.id, body) }),
        );
      },
    ),
  );

  r.delete(
    '/meta/user-views/:id',
    validated({ params: z.object({ id: z.uuid() }) }, async ({ params }, _ctx, req, res) => {
      await meta.deleteView(req, params.id);
      res.status(204).end();
    }),
  );

  // The client's module settings and feature flags (permission `setting.<module>` per module).
  r.get('/admin/settings', async (req, res) => {
    res.json(SettingsResponseSchema.parse(await settings.list(req)));
  });

  r.put(
    '/admin/settings/:key',
    validated(
      {
        params: z.object({
          key: z.string().regex(/^(flag:)?[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/),
        }),
        body: UpdateSettingRequestSchema,
      },
      async ({ params, body }, _ctx, req, res) => {
        res.json(
          SettingsResponseSchema.parse(
            await settings.update(req, params.key, body.value ?? null, body.version),
          ),
        );
      },
    ),
  );

  return r;
}
