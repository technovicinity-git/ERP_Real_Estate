// Number series routes (docs/07 /admin/number-series, P1-09). Series of the request's company
// (X-Company-Id). Reading needs `core.number_series.read`; creating `.create`; editing a series
// and the company's `{FY}` style `.update` — every write audited.
import {
  CreateNumberSeriesRequestSchema,
  DocumentTypesResponseSchema,
  NumberingSettingsRequestSchema,
  NumberingSettingsResponseSchema,
  NumberSeriesListResponseSchema,
  NumberSeriesResponseSchema,
  PreviewNumberFormatRequestSchema,
  PreviewNumberFormatResponseSchema,
  UpdateNumberSeriesRequestSchema,
} from '@nexus/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { validated } from '../middleware/validate.js';
import { requirePermission } from '../rbac/http.js';
import { inTransaction } from '../repo-context.js';
import type { NumberSeriesAdmin } from './number-series-admin.js';

const SeriesParams = z.object({ id: z.uuid() });

export function numberSeriesRoutes(admin: NumberSeriesAdmin): Router {
  const r = Router();
  const read = requirePermission('core.number_series.read');
  const tx = inTransaction;

  r.get('/admin/number-series', read, async (req, res) => {
    const list = await tx(req, admin.db, {}, (repo) => admin.list(repo));
    res.json(NumberSeriesListResponseSchema.parse(list));
  });

  r.get('/admin/number-series/doc-types', read, (_req, res) => {
    res.json(DocumentTypesResponseSchema.parse({ items: admin.documentTypes() }));
  });

  r.post(
    '/admin/number-series/preview',
    read,
    validated({ body: PreviewNumberFormatRequestSchema }, async ({ body }, _ctx, req, res) => {
      const out = await tx(req, admin.db, {}, (repo) => admin.preview(repo, body));
      res.json(PreviewNumberFormatResponseSchema.parse(out));
    }),
  );

  r.put(
    '/admin/number-series/settings',
    requirePermission('core.number_series.update'),
    validated({ body: NumberingSettingsRequestSchema }, async ({ body }, _ctx, req, res) => {
      const out = await tx(req, admin.db, {}, (repo) =>
        admin.setFiscalYearLabel(repo, body.fiscalYearLabel),
      );
      res.json(NumberingSettingsResponseSchema.parse(out));
    }),
  );

  r.get(
    '/admin/number-series/:id',
    read,
    validated({ params: SeriesParams }, async ({ params }, _ctx, req, res) => {
      const series = await tx(req, admin.db, {}, (repo) => admin.get(repo, params.id));
      res.json(NumberSeriesResponseSchema.parse({ series }));
    }),
  );

  r.post(
    '/admin/number-series',
    requirePermission('core.number_series.create'),
    validated({ body: CreateNumberSeriesRequestSchema }, async ({ body }, _ctx, req, res) => {
      const series = await tx(req, admin.db, {}, (repo) => admin.create(repo, body));
      res.status(201).json(NumberSeriesResponseSchema.parse({ series }));
    }),
  );

  r.patch(
    '/admin/number-series/:id',
    requirePermission('core.number_series.update'),
    validated(
      { params: SeriesParams, body: UpdateNumberSeriesRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const series = await tx(req, admin.db, {}, (repo) => admin.update(repo, params.id, body));
        res.json(NumberSeriesResponseSchema.parse({ series }));
      },
    ),
  );

  return r;
}
