// Accounting action endpoints (07 §4, P4-01/P4-02/P4-06). CRUD of accounts, vouchers, mappings
// and parties goes through the generic `/e/:entity` API; these are the business operations.
// erp-api hands in its plumbing (`RouteKit`) so the module never imports the app.
import {
  AccountingSetupRequestSchema,
  AccountingSetupResponseSchema,
  AccountPickerResponseSchema,
  CreateFiscalYearRequestSchema,
  FiscalYearListResponseSchema,
  FiscalYearSchema,
  MappingStatusResponseSchema,
  PeriodLockRequestSchema,
  PeriodSchema,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

import type { AccountingService } from './service.js';

export interface RouteKit {
  requirePermission(key: string): RequestHandler;
  /** Any one of the keys. */
  requireAnyPermission(keys: readonly string[]): RequestHandler;
  validated<B extends z.ZodType, P extends z.ZodType>(
    schemas: { body?: B; params?: P },
    handler: (
      input: { body: z.infer<B>; params: z.infer<P> },
      req: Request,
      res: Response,
    ) => Promise<void>,
  ): RequestHandler;
  /** One transaction with the request's tenant/company/user (and the permission's row scope). */
  transaction<T>(
    req: Request,
    permission: string | null,
    fn: (repo: RepoContext) => Promise<T>,
  ): Promise<T>;
  /** The company's fiscal year start month (companies.fiscal_year_start). */
  fiscalYearStart(req: Request): Promise<number>;
}

const Id = z.object({ id: z.uuid() });

export function accountingRoutes(service: AccountingService, kit: RouteKit): Router {
  const r = Router();

  r.post(
    '/accounting/setup',
    kit.requirePermission('acc.account.create'),
    kit.validated({ body: AccountingSetupRequestSchema }, async ({ body }, req, res) => {
      const month = await kit.fiscalYearStart(req);
      const out = await kit.transaction(req, 'acc.account.create', (repo) =>
        service.setup(repo, { template: body.template, fiscalYearStartMonth: month }),
      );
      res.json(AccountingSetupResponseSchema.parse(out));
    }),
  );

  r.get(
    '/accounting/accounts',
    kit.requireAnyPermission(['acc.account.read', 'acc.voucher.create', 'acc.voucher.read']),
    async (req, res) => {
      const items = await kit.transaction(req, null, (repo) => service.accounts(repo));
      res.json(AccountPickerResponseSchema.parse({ items }));
    },
  );

  r.get(
    '/accounting/fiscal-years',
    kit.requireAnyPermission(['acc.period.lock', 'acc.voucher.read', 'acc.account.read']),
    async (req, res) => {
      const items = await kit.transaction(req, null, (repo) => service.fiscalYears(repo));
      res.json(FiscalYearListResponseSchema.parse({ items }));
    },
  );

  r.post(
    '/accounting/fiscal-years',
    kit.requirePermission('acc.period.lock'),
    kit.validated({ body: CreateFiscalYearRequestSchema }, async ({ body }, req, res) => {
      const fy = await kit.transaction(req, 'acc.period.lock', (repo) =>
        service.createFiscalYear(repo, body.startDate),
      );
      res.status(201).json({
        fiscalYear: FiscalYearSchema.pick({
          id: true,
          name: true,
          startDate: true,
          endDate: true,
        }).parse(fy),
      });
    }),
  );

  r.post(
    '/accounting/periods/:id/lock',
    kit.requirePermission('acc.period.lock'),
    kit.validated(
      { params: Id, body: PeriodLockRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'acc.period.lock', (repo) =>
          service.setPeriodLock(repo, params.id, body.locked),
        );
        res.json({ period: PeriodSchema.pick({ id: true, name: true, locked: true }).parse(out) });
      },
    ),
  );

  r.get(
    '/accounting/mappings',
    kit.requireAnyPermission(['acc.account.read', 'acc.account.update']),
    async (req, res) => {
      const items = await kit.transaction(req, null, (repo) => service.mappingStatus(repo));
      res.json(MappingStatusResponseSchema.parse({ items }));
    },
  );

  return r;
}
