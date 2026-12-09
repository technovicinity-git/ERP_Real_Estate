// HR action endpoints (07 §4 "HR", P7-01, P7-02). Employees, departments, designations, grades,
// shifts, events, holidays, leave types and leave applications go through the generic
// `/e/:entity` API (approval through the workflow API); these are the employee's service record
// and leave balances, balance adjustment, the accrual run ("Run now" of the daily job), the
// standard leave types and the year's holidays with the fixed-date template.
import {
  EmployeeHistoryResponseSchema,
  HolidaysResponseSchema,
  LeaveAccrueRequestSchema,
  LeaveAccrueResponseSchema,
  LeaveAdjustRequestSchema,
  LeaveAdjustResponseSchema,
  LeaveBalancesResponseSchema,
  LoadHolidaysRequestSchema,
  LoadHolidaysResponseSchema,
  LoadLeaveTypesResponseSchema,
  todayIn,
  YearSchema,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

import type { EmployeeService } from './employee-service.js';
import type { LeaveService } from './leave-service.js';

/** erp-api's plumbing (structural; the same shape the other modules use). */
export interface RouteKit {
  requirePermission(key: string): RequestHandler;
  validated<B extends z.ZodType, P extends z.ZodType>(
    schemas: { body?: B; params?: P },
    handler: (
      input: { body: z.infer<B>; params: z.infer<P> },
      req: Request,
      res: Response,
    ) => Promise<void>,
  ): RequestHandler;
  transaction<T>(
    req: Request,
    permission: string | null,
    fn: (repo: RepoContext) => Promise<T>,
  ): Promise<T>;
}

const Id = z.object({ id: z.uuid() });
const yearOf = (req: Request) => {
  const q = YearSchema.safeParse(req.query['year']);
  return q.success ? q.data : Number(todayIn().slice(0, 4));
};

export function hrRoutes(employees: EmployeeService, leave: LeaveService, kit: RouteKit): Router {
  const r = Router();

  r.get(
    '/hr/employees/:id/history',
    kit.requirePermission('hr.event.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'hr.event.read', (repo) =>
        employees.history(repo, params.id),
      );
      res.json(EmployeeHistoryResponseSchema.parse(out));
    }),
  );

  r.get(
    '/hr/leave/balances/:id',
    kit.requirePermission('hr.leave.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'hr.leave.read', (repo) =>
        leave.balances(repo, params.id, yearOf(req)),
      );
      res.json(LeaveBalancesResponseSchema.parse(out));
    }),
  );

  r.post(
    '/hr/leave/balances/adjust',
    kit.requirePermission('hr.leave.adjust'),
    kit.validated({ body: LeaveAdjustRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'hr.leave.adjust', (repo) => leave.adjust(repo, body));
      res.json(LeaveAdjustResponseSchema.parse(out));
    }),
  );

  r.post(
    '/hr/leave/accrue',
    kit.requirePermission('hr.leave.adjust'),
    kit.validated({ body: LeaveAccrueRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'hr.leave.adjust', (repo) =>
        leave.accrue(repo, body.year),
      );
      res.json(LeaveAccrueResponseSchema.parse(out));
    }),
  );

  r.post(
    '/hr/leave/types/load-standard',
    kit.requirePermission('hr.leave_type.create'),
    kit.validated({}, async (_input, req, res) => {
      const out = await kit.transaction(req, 'hr.leave_type.create', (repo) =>
        leave.loadStandardTypes(repo),
      );
      res.json(LoadLeaveTypesResponseSchema.parse(out));
    }),
  );

  r.get('/hr/holidays', kit.requirePermission('hr.holiday.read'), async (req, res, next) => {
    try {
      const out = await kit.transaction(req, 'hr.holiday.read', (repo) =>
        leave.holidays(repo, yearOf(req)),
      );
      res.json(HolidaysResponseSchema.parse(out));
    } catch (e) {
      next(e);
    }
  });

  r.post(
    '/hr/holidays/load-fixed',
    kit.requirePermission('hr.holiday.create'),
    kit.validated({ body: LoadHolidaysRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'hr.holiday.create', (repo) =>
        leave.loadFixedHolidays(repo, body.year),
      );
      res.json(LoadHolidaysResponseSchema.parse(out));
    }),
  );

  return r;
}
