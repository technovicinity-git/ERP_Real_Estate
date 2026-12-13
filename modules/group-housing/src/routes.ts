// Group housing action endpoints (08-MODULES/group-housing.md §1–§2, 07 §4; P5b-02, P5b-03).
// Lands, Groups, land owners and decisions use the generic `/e/:entity` API.
//   GET  /group-housing/lands/:id/units                 units grid (gh.land.read)
//   POST /group-housing/lands/:id/units/generate        (re)generate units (gh.land.update)
//   POST /group-housing/land-units/reserve              (gh.land_unit.reserve)
//   POST /group-housing/land-units/release              (gh.land_unit.release)
//   POST /group-housing/members                         register once (gh.member.create)
//   GET  /group-housing/groups/:id/preview              Group builder (gh.group.read)
//   POST /group-housing/groups/:id/members              add (gh.group.update)
//   POST /group-housing/groups/:id/members/:memberId/remove   (gh.group.update)
// Land unit sales (P5b-04, company books):
//   GET  /group-housing/unit-sales/options               lands on sale, cash/bank (gh.unit_sale.create)
//   POST /group-housing/unit-sales                       one-step sale (gh.unit_sale.create)
//   GET  /group-housing/unit-sales/:id                   sale page (gh.unit_sale.read)
//   POST /group-housing/unit-sales/:id/payments          receipt (gh.unit_sale.collect)
//   POST /group-housing/unit-sales/:id/payments/:paymentId/cancel   (gh.unit_sale.cancel)
//   POST /group-housing/unit-sales/:id/cancel            (gh.unit_sale.cancel)
// Group projects (P5b-05):
//   GET  /group-housing/projects                         (gh.project.read)
//   POST /group-housing/projects                         project + joint account (gh.project.create)
//   GET  /group-housing/projects/:id                     (gh.project.read)
//   POST /group-housing/projects/:id/lands               (gh.project.update)
//   POST /group-housing/projects/:id/groups              stayed Group joins (gh.project.update)
//   GET  /group-housing/unassigned                       (gh.project.read)
// Planning, funding and execution (P5b-07 … P5b-09): see plan-routes.ts; replacement, lottery,
// allocation and closure (P5b-10, P5b-11): see alloc-routes.ts.
import {
  AddGroupMemberRequestSchema,
  AddProjectGroupRequestSchema,
  AddProjectLandRequestSchema,
  CancelUnitSalePaymentRequestSchema,
  CancelUnitSaleRequestSchema,
  CreateGroupProjectRequestSchema,
  CreateUnitSaleRequestSchema,
  GenerateLandUnitsRequestSchema,
  GroupPreviewSchema,
  GroupProjectDetailSchema,
  GroupProjectListResponseSchema,
  LandUnitsResponseSchema,
  MemberResponseSchema,
  ReceiveUnitSalePaymentRequestSchema,
  RegisterMemberRequestSchema,
  ReleaseLandUnitsRequestSchema,
  RemoveGroupMemberRequestSchema,
  ReserveLandUnitsRequestSchema,
  UnassignedResponseSchema,
  UnitSaleOptionsSchema,
  UnitSaleResponseSchema,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

import { allocRoutes, type AllocRouteServices } from './alloc-routes.js';
import { planRoutes, type PlanRouteServices } from './plan-routes.js';
import { portalRoutes } from './portal-routes.js';
import type { PortalService } from './portal-service.js';
import type { GroupProjectService } from './project-service.js';
import type { UnitSaleService } from './sale-service.js';
import type { GroupHousingService } from './service.js';

/** erp-api's plumbing (structural; the same shape the other modules use). */
export interface RouteKit {
  requirePermission(key: string): RequestHandler;
  requireAnyPermission(keys: readonly string[]): RequestHandler;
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
const GroupMember = z.object({ id: z.uuid(), memberId: z.uuid() });
const SalePayment = z.object({ id: z.uuid(), paymentId: z.uuid() });

export interface GroupHousingRouteServices {
  sales: UnitSaleService;
  projects: GroupProjectService;
  /** Planning, funding and execution (P5b-07 … P5b-09). */
  plan?: PlanRouteServices;
  /** Defaults & replacement, lottery & allocation, closure (P5b-10, P5b-11). */
  alloc?: AllocRouteServices;
  /** The member portal (P5b-12). */
  portal?: PortalService;
}

export function groupHousingRoutes(
  service: GroupHousingService,
  kit: RouteKit,
  more?: GroupHousingRouteServices,
): Router {
  const r = Router();
  if (more) {
    saleRoutes(r, more.sales, kit);
    projectRoutes(r, more.projects, kit);
    if (more.plan) planRoutes(r, more.plan, kit);
    if (more.alloc) allocRoutes(r, more.alloc, kit);
    if (more.portal) portalRoutes(r, more.portal, kit);
  }

  r.get(
    '/group-housing/lands/:id/units',
    kit.requirePermission('gh.land.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'gh.land.read', (repo) =>
        service.landUnits(repo, params.id),
      );
      res.json(LandUnitsResponseSchema.parse(out));
    }),
  );

  r.post(
    '/group-housing/lands/:id/units/generate',
    kit.requirePermission('gh.land.update'),
    kit.validated(
      { params: Id, body: GenerateLandUnitsRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.land.update', (repo) =>
          service.generateUnits(repo, params.id, body),
        );
        res.json(LandUnitsResponseSchema.parse(out));
      },
    ),
  );

  r.post(
    '/group-housing/land-units/reserve',
    kit.requirePermission('gh.land_unit.reserve'),
    kit.validated({ body: ReserveLandUnitsRequestSchema }, async ({ body }, req, res) => {
      res.json(
        await kit.transaction(req, 'gh.land_unit.reserve', (repo) => service.reserve(repo, body)),
      );
    }),
  );

  r.post(
    '/group-housing/land-units/release',
    kit.requirePermission('gh.land_unit.release'),
    kit.validated({ body: ReleaseLandUnitsRequestSchema }, async ({ body }, req, res) => {
      res.json(
        await kit.transaction(req, 'gh.land_unit.release', (repo) => service.release(repo, body)),
      );
    }),
  );

  r.post(
    '/group-housing/members',
    kit.requirePermission('gh.member.create'),
    kit.validated({ body: RegisterMemberRequestSchema }, async ({ body }, req, res) => {
      const member = await kit.transaction(req, 'gh.member.create', (repo) =>
        service.registerMember(repo, body),
      );
      res.status(201).json(MemberResponseSchema.parse({ member }));
    }),
  );

  r.get(
    '/group-housing/groups/:id/preview',
    kit.requirePermission('gh.group.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'gh.group.read', (repo) =>
        service.groupPreview(repo, params.id),
      );
      res.json(GroupPreviewSchema.parse(out));
    }),
  );

  r.post(
    '/group-housing/groups/:id/members',
    kit.requirePermission('gh.group.update'),
    kit.validated(
      { params: Id, body: AddGroupMemberRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.group.update', (repo) =>
          service.addGroupMember(repo, params.id, body.memberId),
        );
        res.json(GroupPreviewSchema.parse(out));
      },
    ),
  );

  r.post(
    '/group-housing/groups/:id/members/:memberId/remove',
    kit.requirePermission('gh.group.update'),
    kit.validated(
      { params: GroupMember, body: RemoveGroupMemberRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.group.update', (repo) =>
          service.removeGroupMember(repo, params.id, params.memberId, body.reason),
        );
        res.json(GroupPreviewSchema.parse(out));
      },
    ),
  );

  return r;
}

function saleRoutes(r: Router, sales: UnitSaleService, kit: RouteKit) {
  r.get(
    '/group-housing/unit-sales/options',
    kit.requirePermission('gh.unit_sale.create'),
    async (req, res) => {
      const out = await kit.transaction(req, 'gh.unit_sale.create', (repo) => sales.options(repo));
      res.json(UnitSaleOptionsSchema.parse(out));
    },
  );

  r.post(
    '/group-housing/unit-sales',
    kit.requirePermission('gh.unit_sale.create'),
    kit.validated({ body: CreateUnitSaleRequestSchema }, async ({ body }, req, res) => {
      const sale = await kit.transaction(req, 'gh.unit_sale.create', (repo) =>
        sales.create(repo, body),
      );
      res.status(201).json(UnitSaleResponseSchema.parse({ sale }));
    }),
  );

  r.get(
    '/group-housing/unit-sales/:id',
    kit.requirePermission('gh.unit_sale.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const sale = await kit.transaction(req, 'gh.unit_sale.read', (repo) =>
        sales.detail(repo, params.id),
      );
      res.json(UnitSaleResponseSchema.parse({ sale }));
    }),
  );

  r.post(
    '/group-housing/unit-sales/:id/payments',
    kit.requirePermission('gh.unit_sale.collect'),
    kit.validated(
      { params: Id, body: ReceiveUnitSalePaymentRequestSchema },
      async ({ params, body }, req, res) => {
        const sale = await kit.transaction(req, 'gh.unit_sale.collect', (repo) =>
          sales.receive(repo, params.id, body),
        );
        res.status(201).json(UnitSaleResponseSchema.parse({ sale }));
      },
    ),
  );

  r.post(
    '/group-housing/unit-sales/:id/payments/:paymentId/cancel',
    kit.requirePermission('gh.unit_sale.cancel'),
    kit.validated(
      { params: SalePayment, body: CancelUnitSalePaymentRequestSchema },
      async ({ params, body }, req, res) => {
        const sale = await kit.transaction(req, 'gh.unit_sale.cancel', (repo) =>
          sales.cancelPayment(repo, params.id, params.paymentId, body),
        );
        res.json(UnitSaleResponseSchema.parse({ sale }));
      },
    ),
  );

  r.post(
    '/group-housing/unit-sales/:id/cancel',
    kit.requirePermission('gh.unit_sale.cancel'),
    kit.validated(
      { params: Id, body: CancelUnitSaleRequestSchema },
      async ({ params, body }, req, res) => {
        const sale = await kit.transaction(req, 'gh.unit_sale.cancel', (repo) =>
          sales.cancel(repo, params.id, body),
        );
        res.json(UnitSaleResponseSchema.parse({ sale }));
      },
    ),
  );
}

function projectRoutes(r: Router, projects: GroupProjectService, kit: RouteKit) {
  r.get('/group-housing/projects', kit.requirePermission('gh.project.read'), async (req, res) => {
    const out = await kit.transaction(req, 'gh.project.read', (repo) => projects.list(repo));
    res.json(GroupProjectListResponseSchema.parse(out));
  });

  r.post(
    '/group-housing/projects',
    kit.requirePermission('gh.project.create'),
    kit.validated({ body: CreateGroupProjectRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'gh.project.create', (repo) =>
        projects.create(repo, body),
      );
      res.status(201).json(GroupProjectDetailSchema.parse(out));
    }),
  );

  r.get(
    '/group-housing/projects/:id',
    kit.requirePermission('gh.project.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'gh.project.read', (repo) =>
        projects.detail(repo, params.id),
      );
      res.json(GroupProjectDetailSchema.parse(out));
    }),
  );

  r.post(
    '/group-housing/projects/:id/lands',
    kit.requirePermission('gh.project.update'),
    kit.validated(
      { params: Id, body: AddProjectLandRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.project.update', (repo) =>
          projects.addLand(repo, params.id, body.landId),
        );
        res.json(GroupProjectDetailSchema.parse(out));
      },
    ),
  );

  r.post(
    '/group-housing/projects/:id/groups',
    kit.requirePermission('gh.project.update'),
    kit.validated(
      { params: Id, body: AddProjectGroupRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.project.update', (repo) =>
          projects.addGroup(repo, params.id, body.groupId),
        );
        res.json(GroupProjectDetailSchema.parse(out));
      },
    ),
  );

  r.get('/group-housing/unassigned', kit.requirePermission('gh.project.read'), async (req, res) => {
    const out = await kit.transaction(req, 'gh.project.read', (repo) => projects.unassigned(repo));
    res.json(UnassignedResponseSchema.parse(out));
  });
}
