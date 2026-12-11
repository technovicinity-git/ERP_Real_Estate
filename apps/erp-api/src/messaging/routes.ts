// Platform settings → Integrations, Message templates, Message log (07 §4.6, P1-10). Provider
// setup and wording changes need `core.integration.update` (high risk, audited); the log needs
// `core.message_log.read` / `.retry`.
import {
  CreateProviderRequestSchema,
  MessageLogEntrySchema,
  MessageLogQuerySchema,
  MessageLogResponseSchema,
  MessageTemplatesResponseSchema,
  MessageTemplateViewSchema,
  PresetsResponseSchema,
  PreviewTemplateRequestSchema,
  PreviewTemplateResponseSchema,
  ProviderResponseSchema,
  ProvidersQuerySchema,
  ProvidersResponseSchema,
  SaveTemplateTextRequestSchema,
  TemplateTextParamsSchema,
  TestProviderRequestSchema,
  TestProviderResponseSchema,
  UpdateProviderRequestSchema,
} from '@nexus/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { validated } from '../middleware/validate.js';
import { requirePermission } from '../rbac/http.js';
import { inTransaction as tx } from '../repo-context.js';
import type { MessagingService } from './messaging-service.js';
import type { ProvidersAdmin } from './providers-admin.js';
import type { TemplatesAdmin } from './templates-admin.js';

const IdParams = z.object({ id: z.uuid() });
const VersionQuery = z.object({ version: z.coerce.number().int().min(1) });

export interface MessagingRouteDeps {
  messaging: MessagingService;
  providers: ProvidersAdmin;
  templates: TemplatesAdmin;
}

export function messagingRoutes({ messaging, providers, templates }: MessagingRouteDeps): Router {
  const r = Router();
  const read = requirePermission('core.integration.read');
  const write = requirePermission('core.integration.update');
  const db = messaging.db;

  // ------------------------------------------------------------------ providers
  r.get('/admin/integrations/presets', read, (_req, res) => {
    res.json(PresetsResponseSchema.parse({ items: providers.presets() }));
  });

  r.get(
    '/admin/integrations/providers',
    read,
    validated({ query: ProvidersQuerySchema }, async ({ query }, _ctx, req, res) => {
      const items = await tx(req, db, {}, (repo) => providers.list(repo, query.channel));
      res.json(ProvidersResponseSchema.parse({ items, emailFallback: messaging.emailFallback }));
    }),
  );

  r.get(
    '/admin/integrations/providers/:id',
    read,
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const provider = await tx(req, db, {}, (repo) => providers.get(repo, params.id));
      res.json(ProviderResponseSchema.parse({ provider }));
    }),
  );

  r.post(
    '/admin/integrations/providers',
    write,
    validated({ body: CreateProviderRequestSchema }, async ({ body }, _ctx, req, res) => {
      const provider = await tx(req, db, {}, (repo) => providers.create(repo, body));
      res.status(201).json(ProviderResponseSchema.parse({ provider }));
    }),
  );

  r.patch(
    '/admin/integrations/providers/:id',
    write,
    validated(
      { params: IdParams, body: UpdateProviderRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const provider = await tx(req, db, {}, (repo) => providers.update(repo, params.id, body));
        res.json(ProviderResponseSchema.parse({ provider }));
      },
    ),
  );

  r.delete(
    '/admin/integrations/providers/:id',
    write,
    validated(
      { params: IdParams, query: VersionQuery },
      async ({ params, query }, _ctx, req, res) => {
        await tx(req, db, {}, (repo) => providers.remove(repo, params.id, query.version));
        res.status(204).end();
      },
    ),
  );

  r.post(
    '/admin/integrations/providers/:id/test',
    write,
    validated(
      { params: IdParams, body: TestProviderRequestSchema },
      async ({ params, body }, ctx, req, res) => {
        const result = await tx(req, db, {}, (repo) =>
          providers.test(repo, params.id, body.to, ctx.locale),
        );
        res.json(TestProviderResponseSchema.parse(result));
      },
    ),
  );

  // ------------------------------------------------------------------ templates
  r.get('/admin/message-templates', read, async (req, res) => {
    const items = await tx(req, db, {}, (repo) => templates.list(repo));
    res.json(MessageTemplatesResponseSchema.parse({ items }));
  });

  r.post(
    '/admin/message-templates/preview',
    read,
    validated({ body: PreviewTemplateRequestSchema }, ({ body }, _ctx, _req, res) => {
      res.json(PreviewTemplateResponseSchema.parse(templates.preview(body)));
    }),
  );

  r.put(
    '/admin/message-templates/:key/:channel/:locale',
    write,
    validated(
      { params: TemplateTextParamsSchema, body: SaveTemplateTextRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const view = await tx(req, db, {}, (repo) => templates.save(repo, params, body));
        res.json(MessageTemplateViewSchema.parse(view));
      },
    ),
  );

  r.delete(
    '/admin/message-templates/:key/:channel/:locale',
    write,
    validated(
      { params: TemplateTextParamsSchema, query: VersionQuery },
      async ({ params, query }, _ctx, req, res) => {
        const view = await tx(req, db, {}, (repo) => templates.reset(repo, params, query.version));
        res.json(MessageTemplateViewSchema.parse(view));
      },
    ),
  );

  // ------------------------------------------------------------------ message log
  r.get(
    '/admin/message-log',
    requirePermission('core.message_log.read'),
    validated({ query: MessageLogQuerySchema }, async ({ query }, _ctx, req, res) => {
      const page = await tx(req, db, {}, (repo) => messaging.log(repo, query));
      res.json(MessageLogResponseSchema.parse(page));
    }),
  );

  r.get(
    '/admin/message-log/:id',
    requirePermission('core.message_log.read'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const entry = await tx(req, db, {}, (repo) => messaging.entryById(repo, params.id));
      res.json(MessageLogEntrySchema.parse(entry));
    }),
  );

  r.post(
    '/admin/message-log/:id/retry',
    requirePermission('core.message_log.retry'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const entry = await tx(req, db, {}, (repo) => messaging.retry(repo, params.id));
      res.json(MessageLogEntrySchema.parse(entry));
    }),
  );

  return r;
}
