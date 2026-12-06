// Report, budget, fixed-asset and year-end endpoints (07 §4, P4-07, P4-08). The budget and asset
// routes belong to their features (manifest `owns.routes`): off with the feature.
import {
  ACCOUNTING_REPORT_KEYS,
  AccountingReportQuerySchema,
  AccountingReportSchema,
  AppError,
  BudgetCheckRequestSchema,
  BudgetCheckResponseSchema,
  CloseYearResponseSchema,
  DepreciationRunRequestSchema,
  DepreciationRunResponseSchema,
  DisposeAssetRequestSchema,
  DisposeAssetResponseSchema,
  FixedAssetsResponseSchema,
  ReopenYearRequestSchema,
} from '@nexus/contracts';
import { type Request, Router } from 'express';
import { z } from 'zod';

import type { PeriodEndService } from './period-end.js';
import { reportCsv, type ReportParams } from './reports.js';
import type { RouteKit } from './routes.js';

const Id = z.object({ id: z.uuid() });
const ReportKey = z.object({ key: z.enum(ACCOUNTING_REPORT_KEYS) });

function reportInput(req: Request) {
  const params = ReportKey.safeParse(req.params);
  if (!params.success) throw new AppError('NOT_FOUND', 'No such report');
  const query = AccountingReportQuerySchema.safeParse(req.query);
  if (!query.success) {
    throw new AppError('VALIDATION_FAILED', 'Check the report options', {
      details: query.error.issues.map((i) => ({
        path: i.path.join('.'),
        code: 'invalid',
        message: i.message,
      })),
    });
  }
  const q = query.data;
  const p: ReportParams = {
    from: q.from,
    to: q.to,
    asOf: q.asOf,
    accountId: q.accountId,
    partyId: q.partyId,
    costCenterId: q.costCenterId,
    nature: q.nature,
    fiscalYearId: q.fiscalYearId,
    showZero: q.showZero,
    groupsOnly: q.groupsOnly,
  };
  return { key: params.data.key, params: p };
}

export function periodEndRoutes(service: PeriodEndService, kit: RouteKit): Router {
  const r = Router();

  // ---------------------------------------------------------------- reports (P4-07)
  r.get('/accounting/reports/:key', kit.requirePermission('acc.report.read'), async (req, res) => {
    const { key, params } = reportInput(req);
    const out = await kit.transaction(req, 'acc.report.read', (repo) =>
      service.reports.run(repo, key, params),
    );
    res.json(AccountingReportSchema.parse(out));
  });

  r.get(
    '/accounting/reports/:key/csv',
    kit.requirePermission('acc.report.export'),
    async (req, res) => {
      const { key, params } = reportInput(req);
      const out = await kit.transaction(req, 'acc.report.export', async (repo) => {
        const report = await service.reports.run(repo, key, params);
        await service.auditExport(repo, key, { ...params, format: 'csv' });
        return report;
      });
      const name = `${key}-${'to' in out ? out.to : out.asOf}.csv`;
      res
        .type('text/csv; charset=utf-8')
        .setHeader('Content-Disposition', `attachment; filename="${name}"`)
        .send(`\uFEFF${reportCsv(out)}`);
    },
  );

  // ---------------------------------------------------------------- budgets (P4-08)
  r.post(
    '/accounting/budget-check',
    kit.requireAnyPermission(['acc.voucher.create', 'acc.voucher.update', 'acc.voucher.read']),
    kit.validated({ body: BudgetCheckRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, null, (repo) => service.budgetCheck(repo, body));
      res.json(BudgetCheckResponseSchema.parse(out));
    }),
  );

  // ---------------------------------------------------------------- fixed assets (P4-08)
  r.get('/accounting/assets', kit.requirePermission('acc.asset.read'), async (req, res) => {
    const out = await kit.transaction(req, 'acc.asset.read', (repo) => service.fixedAssets(repo));
    res.json(FixedAssetsResponseSchema.parse(out));
  });

  r.post(
    '/accounting/depreciation/run',
    kit.requirePermission('acc.asset.depreciate'),
    kit.validated({ body: DepreciationRunRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'acc.asset.depreciate', (repo) =>
        service.runDepreciation(repo, body.month, 'manual'),
      );
      res
        .status(out.run && !out.skipped ? 201 : 200)
        .json(DepreciationRunResponseSchema.parse(out));
    }),
  );

  r.post(
    '/accounting/assets/:id/dispose',
    kit.requirePermission('acc.asset.dispose'),
    kit.validated(
      { params: Id, body: DisposeAssetRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'acc.asset.dispose', (repo) =>
          service.dispose(repo, params.id, body),
        );
        res.json(DisposeAssetResponseSchema.parse(out));
      },
    ),
  );

  // ---------------------------------------------------------------- year-end close (P4-08)
  r.post(
    '/accounting/fiscal-years/:id/close',
    kit.requirePermission('acc.period.close'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'acc.period.close', (repo) =>
        service.closeYear(repo, params.id),
      );
      res.json(CloseYearResponseSchema.parse(out));
    }),
  );

  r.post(
    '/accounting/fiscal-years/:id/reopen',
    kit.requirePermission('acc.period.close'),
    kit.validated(
      { params: Id, body: ReopenYearRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'acc.period.close', (repo) =>
          service.reopenYear(repo, params.id, body.reason),
        );
        res.json(out);
      },
    ),
  );

  return r;
}
