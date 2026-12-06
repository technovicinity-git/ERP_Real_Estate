// Coded parts of the licensed modules (docs/02 §2 "routes / services / hooks", P4-01..P4-03): each
// module's entity hooks and workflow service hooks go into the engine's registries, its action
// routes under /api/v1, and its public service is returned for the other modules. Only modules
// whose code loads (licensed, active or read-only) are installed.
import { AppError } from '@nexus/contracts';
import type { ModuleSet } from '@nexus/core-metadata';
import { companies, type Database, withTenant } from '@nexus/db';
import {
  accountingHooks,
  accountingRoutes,
  AccountingService,
  bankingRoutes,
  BankingService,
  type NumberIssuer,
  periodEndRoutes,
  PeriodEndService,
  type RouteKit,
} from '@nexus/module-accounting';
import { coreAdminPublic } from '@nexus/module-core-admin';
import {
  projectAssignmentTargets,
  realEstateHooks,
  realEstateRoutes,
  RealEstateService,
  type RouteKit as RealEstateRouteKit,
} from '@nexus/module-real-estate';
import { eq } from 'drizzle-orm';
import { type RequestHandler, Router } from 'express';

import type { EntityHookRegistry } from '../entities/hooks.js';
import { validated } from '../middleware/validate.js';
import type { AssignmentTargetRegistry } from '../rbac/assignment-targets.js';
import { requirePermission } from '../rbac/http.js';
import { inTransaction } from '../repo-context.js';
import type { WorkflowHookRegistry } from '../workflow/service.js';

export interface ModuleRuntimeDeps {
  db: Database;
  modules: ModuleSet;
  entityHooks: EntityHookRegistry;
  workflowHooks: WorkflowHookRegistry;
  numbering: NumberIssuer;
  /** Settings in force for a tenant (module settings such as the hold length). */
  settings?: (tenantId: string) => Promise<Record<string, unknown>>;
  /** Data-assignment targets the modules provide (real_estate: projects). */
  targets?: AssignmentTargetRegistry;
}

export interface ModuleRuntimes {
  /** Mount under /api/v1 (`registerRoutes`). */
  router: Router;
  accounting: AccountingService | null;
  banking: BankingService | null;
  periodEnd: PeriodEndService | null;
  realEstate: RealEstateService | null;
}

function requireAnyPermission(keys: readonly string[]): RequestHandler {
  return async (req, _res, next) => {
    for (const key of keys) if (await req.ctx.can(key)) return next();
    throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
  };
}

export function routeKit(db: Database): RouteKit & RealEstateRouteKit {
  return {
    requirePermission: (key) => requirePermission(key),
    requireAnyPermission,
    validated: (schemas, handler) =>
      validated(schemas, (input, _ctx, req, res) =>
        handler(input as Parameters<typeof handler>[0], req, res),
      ),
    transaction: (req, permission, fn) =>
      inTransaction(req, db, permission ? { permission } : {}, fn),
    fiscalYearStart: async (req) => {
      const companyId = req.ctx.companyId;
      if (!companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
      const [row] = await withTenant({ db, tenantId: req.ctx.tenantId! }, (tx) =>
        tx
          .select({ m: companies.fiscalYearStart })
          .from(companies)
          .where(eq(companies.id, companyId)),
      );
      if (!row) throw new AppError('NOT_FOUND', 'Company not found');
      return row.m;
    },
    can: (req, key) => req.ctx.can(key),
  };
}

export function installModuleRuntimes(deps: ModuleRuntimeDeps): ModuleRuntimes {
  const router = Router();
  let accounting: AccountingService | null = null;
  let banking: BankingService | null = null;
  let periodEnd: PeriodEndService | null = null;
  let realEstate: RealEstateService | null = null;
  const loaded = new Set(deps.modules.loaded.map((m) => m.key));

  if (loaded.has('accounting')) {
    accounting = new AccountingService({
      numbering: deps.numbering,
      mappingKeys: () =>
        deps.modules.loaded.flatMap((m) => m.accountMappings.map((a) => ({ ...a, module: m.key }))),
      documentTypes: () =>
        deps.modules.catalog().documentTypes.filter((d) => d.module === 'accounting'),
    });
    periodEnd = new PeriodEndService(accounting);
    const hooks = accountingHooks(
      accounting,
      {
        mappingKeys: () =>
          deps.modules.loaded.flatMap((m) =>
            m.accountMappings.map((a) => ({ ...a, module: m.key })),
          ),
      },
      periodEnd,
    );
    for (const [key, hook] of Object.entries(hooks.entityHooks))
      deps.entityHooks.register(key, hook);
    for (const [key, hook] of Object.entries(hooks.workflowHooks))
      deps.workflowHooks.register(key, hook);
    banking = new BankingService(accounting);
    const kit = routeKit(deps.db);
    router.use(accountingRoutes(accounting, kit));
    router.use(bankingRoutes(banking, kit));
    router.use(periodEndRoutes(periodEnd, kit));
  }

  if (loaded.has('real_estate')) {
    realEstate = new RealEstateService({
      coreAdmin: coreAdminPublic,
      ...(deps.settings ? { settings: deps.settings } : {}),
    });
    for (const [key, hook] of Object.entries(realEstateHooks(realEstate)))
      deps.entityHooks.register(key, hook);
    router.use(realEstateRoutes(realEstate, routeKit(deps.db)));
    deps.targets?.register(projectAssignmentTargets);
  }

  return { router, accounting, banking, periodEnd, realEstate };
}
