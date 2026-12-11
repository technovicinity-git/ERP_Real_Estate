// Studio API (docs/04 §3–4, 07 §5; P3-07/P3-12). Editing the draft needs a studio.*.edit key;
// publishing and rollback studio.package.publish; reading needs cp.instance.read. Previews on
// sample data (P3-11): print needs studio.print.edit, reports studio.report.edit (compiled SQL
// only with studio.advanced.view).
import {
  ApplyTemplateRequestSchema,
  CopyConfigRequestSchema,
  DiffResponseSchema,
  PackageListResponseSchema,
  PackageResponseSchema,
  PrintPreviewRequestSchema,
  PrintPreviewResponseSchema,
  PublishRequestSchema,
  ReportPreviewRequestSchema,
  ReportPreviewResponseSchema,
  SaveDraftRequestSchema,
  SaveTemplateRequestSchema,
  StarterTemplateListResponseSchema,
  StarterTemplateSchema,
  StudioContextSchema,
  ValidateRequestSchema,
  ValidateResponseSchema,
} from '@nexus/control-contracts';
import { Router } from 'express';
import { z } from 'zod';

import { actorOf } from '../audit.js';
import { requireAnyPermission, requirePermission } from '../auth/http.js';
import { validated } from '../middleware/validate.js';
import type { StudioService } from '../studio/service.js';

const Instance = z.object({ instanceId: z.uuid() });
/** Saving the draft (and templates, copy) needs any of the designer keys. */
const STUDIO_EDIT_KEYS = [
  'studio.form.edit',
  'studio.workflow.edit',
  'studio.report.edit',
  'studio.print.edit',
] as const;

export function studioRoutes(studio: StudioService): Router {
  const r = Router();
  const read = requirePermission('cp.instance.read');
  const edit = requireAnyPermission(STUDIO_EDIT_KEYS);
  const publish = requirePermission('studio.package.publish');

  r.get('/studio/templates', read, async (_req, res) => {
    res.json(StarterTemplateListResponseSchema.parse({ data: await studio.templates() }));
  });
  r.post(
    '/studio/templates',
    edit,
    validated({ body: SaveTemplateRequestSchema }, async ({ body }, req, res) => {
      res.status(201).json({
        template: StarterTemplateSchema.parse(await studio.saveTemplate(body, actorOf(req))),
      });
    }),
  );
  r.get(
    '/studio/:instanceId',
    read,
    validated({ params: Instance }, async ({ params }, _req, res) => {
      res.json(StudioContextSchema.parse(await studio.context(params.instanceId)));
    }),
  );
  r.put(
    '/studio/:instanceId/draft',
    edit,
    validated(
      { params: Instance, body: SaveDraftRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          StudioContextSchema.parse(
            await studio.saveDraft(params.instanceId, body.version, body.operations, actorOf(req)),
          ),
        );
      },
    ),
  );
  r.post(
    '/studio/:instanceId/validate',
    read,
    validated(
      { params: Instance, body: ValidateRequestSchema },
      async ({ params, body }, _req, res) => {
        res.json(
          ValidateResponseSchema.parse(await studio.validate(params.instanceId, body.operations)),
        );
      },
    ),
  );
  r.post(
    '/studio/:instanceId/print-preview',
    requirePermission('studio.print.edit'),
    validated(
      { params: Instance, body: PrintPreviewRequestSchema },
      async ({ params, body }, _req, res) => {
        res.json(
          PrintPreviewResponseSchema.parse(await studio.printPreview(params.instanceId, body)),
        );
      },
    ),
  );
  r.post(
    '/studio/:instanceId/report-preview',
    requirePermission('studio.report.edit'),
    validated(
      { params: Instance, body: ReportPreviewRequestSchema },
      async ({ params, body }, req, res) => {
        const advanced = req.vendor?.permissions.has('studio.advanced.view') ?? false;
        res.json(
          ReportPreviewResponseSchema.parse(
            await studio.reportPreview(params.instanceId, body, advanced),
          ),
        );
      },
    ),
  );
  r.get(
    '/studio/:instanceId/diff',
    read,
    validated({ params: Instance }, async ({ params }, _req, res) => {
      res.json(DiffResponseSchema.parse(await studio.diff(params.instanceId)));
    }),
  );
  r.get(
    '/studio/:instanceId/packages',
    read,
    validated({ params: Instance }, async ({ params }, _req, res) => {
      res.json(PackageListResponseSchema.parse({ data: await studio.packages(params.instanceId) }));
    }),
  );
  r.post(
    '/studio/:instanceId/publish',
    publish,
    validated(
      { params: Instance, body: PublishRequestSchema },
      async ({ params, body }, req, res) => {
        res.status(201).json(
          PackageResponseSchema.parse({
            package: await studio.publish(params.instanceId, body.notes, actorOf(req)),
          }),
        );
      },
    ),
  );
  r.post(
    '/studio/:instanceId/packages/:version/rollback',
    publish,
    validated(
      { params: Instance.extend({ version: z.coerce.number().int().min(1) }) },
      async ({ params }, req, res) => {
        res.status(201).json(
          PackageResponseSchema.parse({
            package: await studio.rollback(params.instanceId, params.version, actorOf(req)),
          }),
        );
      },
    ),
  );
  r.post(
    '/studio/:instanceId/apply-template',
    edit,
    validated(
      { params: Instance, body: ApplyTemplateRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          StudioContextSchema.parse(
            await studio.applyTemplate(params.instanceId, body.key, body.version, actorOf(req)),
          ),
        );
      },
    ),
  );
  r.post(
    '/studio/:instanceId/copy-from',
    edit,
    validated(
      { params: Instance, body: CopyConfigRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          StudioContextSchema.parse(
            await studio.copyFrom(
              params.instanceId,
              body.fromInstanceId,
              body.source,
              body.version,
              actorOf(req),
            ),
          ),
        );
      },
    ),
  );
  return r;
}
