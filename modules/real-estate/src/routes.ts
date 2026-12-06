// Real-estate action endpoints (07 §4 "Real estate", P5-01..P5-04, P5-06). CRUD of projects,
// buildings, units, land, landowner agreements and price lists goes through the generic
// `/e/:entity` API; these are the business operations and the availability grid's data. erp-api
// hands in its plumbing (`RouteKit`) so the module never imports the app.
import {
  AppError,
  ApplyPriceListResponseSchema,
  AvailabilityQuerySchema,
  AvailabilityResponseSchema,
  BlockUnitRequestSchema,
  CreateHoldRequestSchema,
  HoldSchema,
  ProjectPickerResponseSchema,
  ReleaseHoldRequestSchema,
  UnblockUnitRequestSchema,
  UNIT_TYPES,
  UnitPriceQuerySchema,
  UnitPriceSchema,
  UnitStatusChangeResponseSchema,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

import type { RealEstateService } from './service.js';

/** erp-api's plumbing (structural; the same shape the accounting module uses). */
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
  /** The acting user's permission check (field privacy: holder names need `re.sale.read`). */
  can(req: Request, key: string): Promise<boolean>;
}

const Id = z.object({ id: z.uuid() });

export const GenerateUnitsRequestSchema = z
  .object({
    positions: z
      .array(
        z
          .string()
          .trim()
          .regex(/^[0-9A-Za-z]{1,4}$/, 'Use 1–4 letters or digits'),
      )
      .min(1)
      .max(26),
    fromLevel: z.number().int().min(-10).max(200),
    toLevel: z.number().int().min(-10).max(200),
    unitType: z.enum(UNIT_TYPES),
    sizeSft: z
      .string()
      .regex(/^\d{1,14}(\.\d{1,4})?$/)
      .nullish(),
    bedrooms: z.number().int().min(0).max(20).nullish(),
    facingByPosition: z.record(z.string(), z.string()).optional(),
  })
  .refine((v) => v.toLevel >= v.fromLevel, {
    message: 'The last floor comes after the first',
    path: ['toLevel'],
  });

function parseQuery<T extends z.ZodType>(schema: T, req: Request): z.infer<T> {
  const out = schema.safeParse(req.query);
  if (!out.success) {
    throw new AppError('VALIDATION_FAILED', 'Check the request', {
      details: out.error.issues.map((i) => ({
        path: i.path.join('.'),
        code: 'invalid',
        message: i.message,
      })),
    });
  }
  return out.data;
}

export function realEstateRoutes(service: RealEstateService, kit: RouteKit): Router {
  const r = Router();

  r.get(
    '/real-estate/projects',
    kit.requireAnyPermission(['re.unit.read', 're.project.read']),
    async (req, res) => {
      const out = await kit.transaction(req, 're.project.read', (repo) => service.projects(repo));
      res.json(ProjectPickerResponseSchema.parse(out));
    },
  );

  r.get('/real-estate/availability', kit.requirePermission('re.unit.read'), async (req, res) => {
    const { projectId } = parseQuery(AvailabilityQuerySchema, req);
    const showNames = await kit.can(req, 're.sale.read');
    const out = await kit.transaction(req, 're.unit.read', (repo) =>
      service.availability(repo, projectId, { showNames }),
    );
    res.json(AvailabilityResponseSchema.parse(out));
  });

  r.get(
    '/real-estate/units/:id/price',
    kit.requirePermission('re.unit.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const { date } = parseQuery(UnitPriceQuerySchema, req);
      const out = await kit.transaction(req, 're.unit.read', (repo) =>
        service.priceOf(repo, params.id, date),
      );
      res.json(UnitPriceSchema.parse(out));
    }),
  );

  r.post(
    '/real-estate/units/:id/block',
    kit.requirePermission('re.unit.block'),
    kit.validated(
      { params: Id, body: BlockUnitRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.unit.block', (repo) =>
          service.block(repo, params.id, body.reason, body.version),
        );
        res.json(UnitStatusChangeResponseSchema.parse(out));
      },
    ),
  );

  r.post(
    '/real-estate/units/:id/unblock',
    kit.requirePermission('re.unit.block'),
    kit.validated(
      { params: Id, body: UnblockUnitRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.unit.block', (repo) =>
          service.unblock(repo, params.id, body.reason ?? null, body.version),
        );
        res.json(UnitStatusChangeResponseSchema.parse(out));
      },
    ),
  );

  r.post(
    '/real-estate/holds',
    kit.requirePermission('re.hold.create'),
    kit.validated({ body: CreateHoldRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 're.hold.create', (repo) => service.hold(repo, body));
      res.status(201).json({ hold: HoldSchema.parse(out.hold), unitVersion: out.unitVersion });
    }),
  );

  r.post(
    '/real-estate/holds/:id/release',
    kit.requirePermission('re.hold.release'),
    kit.validated(
      { params: Id, body: ReleaseHoldRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.hold.release', (repo) =>
          service.release(repo, params.id, body.reason ?? null),
        );
        res.json(out);
      },
    ),
  );

  r.post(
    '/real-estate/price-lists/:id/apply',
    kit.requirePermission('re.price_list.update'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 're.price_list.update', (repo) =>
        service.applyPriceList(repo, params.id),
      );
      res.json(ApplyPriceListResponseSchema.parse(out));
    }),
  );

  r.post(
    '/real-estate/buildings/:id/generate-units',
    kit.requireAnyPermission(['re.unit.write', 're.unit.create']),
    kit.validated(
      { params: Id, body: GenerateUnitsRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.unit.read', (repo) =>
          service.generateUnits(repo, params.id, {
            positions: body.positions,
            fromLevel: body.fromLevel,
            toLevel: body.toLevel,
            unitType: body.unitType,
            sizeSft: body.sizeSft ?? null,
            bedrooms: body.bedrooms ?? null,
            ...(body.facingByPosition ? { facingByPosition: body.facingByPosition } : {}),
          }),
        );
        res.status(201).json(out);
      },
    ),
  );

  return r;
}
