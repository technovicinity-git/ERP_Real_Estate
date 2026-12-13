// Report routes (docs/07 §4.5, P2-15) and the generic list export (07 §4.3 `/e/:entity/export`).
import {
  CreateReportScheduleRequestSchema,
  EntityExportQuerySchema,
  EntityKeyParam,
  EntityVersionQuerySchema,
  ReportDataSchema,
  ReportJobResponseSchema,
  ReportListResponseSchema,
  ReportScheduleSchema,
  ReportSchedulesResponseSchema,
  ReportSummarySchema,
  RunReportRequestSchema,
} from '@nexus/contracts';
import { type Response, Router } from 'express';
import { z } from 'zod';

import { validated } from '../middleware/validate.js';
import type { ReportService } from './service.js';

const KeyParams = z.object({ key: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/) });
const MIME = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

function sendFile(
  res: Response,
  body: Buffer,
  name: string,
  format: 'csv' | 'xlsx',
  truncated = false,
) {
  res.setHeader('Content-Type', MIME[format]);
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  if (truncated) res.setHeader('X-Report-Truncated', 'true');
  res.send(body);
}

export function reportRoutes(service: ReportService): Router {
  const r = Router();

  r.get('/reports', async (req, res) => {
    res.json(ReportListResponseSchema.parse(await service.list(req)));
  });

  r.get(
    '/reports/:key',
    validated({ params: KeyParams }, async ({ params }, _ctx, req, res) => {
      res.json(ReportSummarySchema.parse(await service.definition(req, params.key)));
    }),
  );

  r.post(
    '/reports/:key/run',
    validated(
      { params: KeyParams, body: RunReportRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        if (body.format === 'json') {
          res.json(ReportDataSchema.parse(await service.run(req, params.key, body.params)));
        } else if (body.format === 'pdf') {
          res
            .status(202)
            .json(
              ReportJobResponseSchema.parse(await service.pdfJob(req, params.key, body.params)),
            );
        } else {
          const file = await service.export(req, params.key, body.params, body.format);
          sendFile(res, file.body, file.name, body.format, file.truncated);
        }
      },
    ),
  );

  r.get(
    '/reports/:key/schedules',
    validated({ params: KeyParams }, async ({ params }, _ctx, req, res) => {
      res.json(
        ReportSchedulesResponseSchema.parse({ items: await service.schedules(req, params.key) }),
      );
    }),
  );

  r.post(
    '/reports/:key/schedule',
    validated(
      { params: KeyParams, body: CreateReportScheduleRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        res
          .status(201)
          .json(ReportScheduleSchema.parse(await service.createSchedule(req, params.key, body)));
      },
    ),
  );

  r.delete(
    '/reports/schedules/:id',
    validated(
      { params: z.object({ id: z.uuid() }), query: EntityVersionQuerySchema },
      async ({ params, query }, _ctx, req, res) => {
        await service.deleteSchedule(req, params.id, query.version);
        res.status(204).end();
      },
    ),
  );

  r.get(
    '/e/:entity/export',
    validated(
      { params: z.object({ entity: EntityKeyParam }), query: EntityExportQuerySchema },
      async ({ params, query }, _ctx, req, res) => {
        const file = await service.exportEntity(req, params.entity, query);
        sendFile(res, file.body, file.name, query.format);
      },
    ),
  );

  return r;
}
