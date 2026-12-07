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
import {
  AddGroupMemberRequestSchema,
  GenerateLandUnitsRequestSchema,
  GroupPreviewSchema,
  LandUnitsResponseSchema,
  MemberResponseSchema,
  RegisterMemberRequestSchema,
  ReleaseLandUnitsRequestSchema,
  RemoveGroupMemberRequestSchema,
  ReserveLandUnitsRequestSchema,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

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

export function groupHousingRoutes(service: GroupHousingService, kit: RouteKit): Router {
  const r = Router();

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
