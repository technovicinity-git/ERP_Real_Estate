// Real-estate action endpoints (07 §4 "Real estate", P5-01..P5-04, P5-06). CRUD of projects,
// buildings, units, land, landowner agreements and price lists goes through the generic
// `/e/:entity` API; these are the business operations and the availability grid's data. erp-api
// hands in its plumbing (`RouteKit`) so the module never imports the app.
import {
  AddProgressRequestSchema,
  AddProgressResponseSchema,
  AllocationPreviewRequestSchema,
  AllocationPreviewSchema,
  AppError,
  ApplicantDuplicatesQuerySchema,
  ApplicantMatchesResponseSchema,
  ApplyPriceListResponseSchema,
  AvailabilityQuerySchema,
  AvailabilityResponseSchema,
  BillLeaseResponseSchema,
  BlockUnitRequestSchema,
  BookingDetailSchema,
  BookingVersionRequestSchema,
  CancelCollectionRequestSchema,
  CancellationDetailSchema,
  CancellationPreviewRequestSchema,
  CancellationPreviewSchema,
  CancelRentReceiptRequestSchema,
  CollectionDetailSchema,
  CollectionSearchQuerySchema,
  CollectionSearchResponseSchema,
  CommissionDetailSchema,
  ConstructionOverviewSchema,
  CreateApplicantRequestSchema,
  CreateApplicantResponseSchema,
  CreateBookingRequestSchema,
  CreateCancellationRequestSchema,
  CreateCollectionRequestSchema,
  CreateHoldRequestSchema,
  CreateTransferRequestSchema,
  CreateWaiverRequestSchema,
  DepositAccountsResponseSchema,
  EndLeaseRequestSchema,
  HandoverSchema,
  HoldSchema,
  LeaseDetailSchema,
  LeaseVersionRequestSchema,
  PayCommissionRequestSchema,
  PaymentPlanOptionsResponseSchema,
  PayRefundRequestSchema,
  ProjectPickerResponseSchema,
  ReachMilestoneRequestSchema,
  ReachMilestoneResponseSchema,
  ReceiveRentRequestSchema,
  RecentCollectionsResponseSchema,
  RegistrationSchema,
  ReleaseHoldRequestSchema,
  RescheduleRequestSchema,
  SaleDetailSchema,
  SendReminderRequestSchema,
  SendReminderResponseSchema,
  SetBudgetRequestSchema,
  TimelineResponseSchema,
  TransferSchema,
  UnblockUnitRequestSchema,
  UNIT_TYPES,
  UnitPriceQuerySchema,
  UnitPriceSchema,
  UnitStatusChangeResponseSchema,
  UpdateBookingRequestSchema,
  UpdateHandoverRequestSchema,
  UpdateRegistrationRequestSchema,
  UpdateSaleRequestSchema,
  WaiverSchema,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

import type { AfterSaleService } from './after-sale-service.js';
import type { BookingService } from './booking-service.js';
import type { CollectionService } from './collection-service.js';
import type { CommissionService } from './commission-service.js';
import type { ConstructionService } from './construction-service.js';
import type { NoticeService } from './notice-service.js';
import type { RentalService } from './rental-service.js';
import type { SaleService } from './sale-service.js';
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

const PlansQuery = z.object({ projectId: z.uuid().optional() });
const MilestoneParams = z.object({
  id: z.uuid(),
  key: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/),
});

export function realEstateRoutes(
  service: RealEstateService,
  kit: RouteKit,
  bookings?: BookingService,
  sales?: {
    sales: SaleService;
    collections: CollectionService;
    afterSale?: AfterSaleService;
    commissions?: CommissionService;
    construction?: ConstructionService;
    rental?: RentalService;
    notices?: NoticeService;
  },
): Router {
  const r = Router();
  if (bookings) bookingRoutes(r, bookings, kit);
  if (sales) saleRoutes(r, sales.sales, sales.collections, kit);
  if (sales?.afterSale) afterSaleRoutes(r, sales.afterSale, kit);
  if (sales?.commissions) commissionRoutes(r, sales.commissions, kit);
  if (sales?.construction) constructionRoutes(r, sales.construction, kit);
  if (sales?.rental) rentalRoutes(r, sales.rental, kit);
  if (sales?.notices) noticeRoutes(r, sales.notices, kit);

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

/** Bookings, applicants, payment plans and schedules (P5-07, P5-08). */
function bookingRoutes(r: Router, bookings: BookingService, kit: RouteKit) {
  r.get(
    '/real-estate/payment-plans',
    kit.requireAnyPermission(['re.booking.create', 're.booking.read']),
    async (req, res) => {
      const { projectId } = parseQuery(PlansQuery, req);
      const out = await kit.transaction(req, null, (repo) =>
        bookings.plans(repo, projectId ?? null),
      );
      res.json(PaymentPlanOptionsResponseSchema.parse(out));
    },
  );

  r.post(
    '/real-estate/bookings',
    kit.requirePermission('re.booking.create'),
    kit.validated({ body: CreateBookingRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 're.booking.create', (repo) =>
        bookings.createDraft(repo, body),
      );
      res.status(out.resumed ? 200 : 201).json(out);
    }),
  );

  r.get(
    '/real-estate/bookings/:id',
    kit.requirePermission('re.booking.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 're.booking.read', (repo) =>
        bookings.detail(repo, params.id),
      );
      res.json(BookingDetailSchema.parse(out));
    }),
  );

  r.patch(
    '/real-estate/bookings/:id',
    kit.requirePermission('re.booking.create'),
    kit.validated(
      { params: Id, body: UpdateBookingRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.booking.create', (repo) =>
          bookings.update(repo, params.id, body),
        );
        res.json(BookingDetailSchema.parse(out));
      },
    ),
  );

  r.post(
    '/real-estate/bookings/:id/ready',
    kit.requirePermission('re.booking.create'),
    kit.validated(
      { params: Id, body: BookingVersionRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.booking.create', (repo) =>
          bookings.markReady(repo, params.id, body.version),
        );
        res.json(BookingDetailSchema.parse(out));
      },
    ),
  );

  r.post(
    '/real-estate/bookings/:id/reschedule',
    kit.requirePermission('re.schedule.reschedule'),
    kit.validated(
      { params: Id, body: RescheduleRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.schedule.reschedule', (repo) =>
          bookings.reschedule(repo, params.id, body),
        );
        res.json(BookingDetailSchema.parse(out));
      },
    ),
  );

  r.post(
    '/real-estate/projects/:id/milestones/:key/reach',
    kit.requirePermission('re.schedule.edit'),
    kit.validated(
      { params: MilestoneParams, body: ReachMilestoneRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.schedule.edit', (repo) =>
          bookings.reachMilestone(repo, params.id, params.key, body.date),
        );
        res.json(ReachMilestoneResponseSchema.parse(out));
      },
    ),
  );

  r.get(
    '/real-estate/applicants/duplicates',
    kit.requirePermission('re.booking.create'),
    async (req, res) => {
      const q = parseQuery(ApplicantDuplicatesQuerySchema, req);
      const out = await kit.transaction(req, null, (repo) =>
        bookings.duplicates(repo, {
          ...(q.phone ? { phone: q.phone } : {}),
          ...(q.nid ? { nid: q.nid } : {}),
        }),
      );
      res.json(ApplicantMatchesResponseSchema.parse(out));
    },
  );

  r.post(
    '/real-estate/applicants',
    kit.requirePermission('re.booking.create'),
    kit.requirePermission('core.party.create'),
    kit.validated({ body: CreateApplicantRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'core.party.create', (repo) =>
        bookings.createApplicant(repo, body),
      );
      res.status(201).json(CreateApplicantResponseSchema.parse(out));
    }),
  );
}

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,100}$/;

/** Sales and money receipts (P5-09, P5-10). */
function saleRoutes(r: Router, sales: SaleService, collections: CollectionService, kit: RouteKit) {
  r.get(
    '/real-estate/sales/:id',
    kit.requirePermission('re.sale.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 're.sale.read', (repo) =>
        sales.detail(repo, params.id),
      );
      res.json(SaleDetailSchema.parse(out));
    }),
  );

  r.patch(
    '/real-estate/sales/:id',
    kit.requirePermission('re.sale.write'),
    kit.validated(
      { params: Id, body: UpdateSaleRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.sale.write', (repo) =>
          sales.update(repo, params.id, body),
        );
        res.json(SaleDetailSchema.parse(out));
      },
    ),
  );

  r.get(
    '/real-estate/sales/:id/timeline',
    kit.requirePermission('re.sale.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const items = await kit.transaction(req, 're.sale.read', (repo) =>
        sales.timeline(repo, params.id),
      );
      res.json(TimelineResponseSchema.parse({ items }));
    }),
  );

  r.get(
    '/real-estate/bookings/:id/sale',
    kit.requireAnyPermission(['re.booking.read', 're.sale.read']),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, null, (repo) => sales.ofBooking(repo, params.id));
      res.json({ sale: out });
    }),
  );

  r.get(
    '/real-estate/collections/search',
    kit.requirePermission('re.collection.create'),
    async (req, res) => {
      const { q } = parseQuery(CollectionSearchQuerySchema, req);
      const items = await kit.transaction(req, 're.collection.create', (repo) =>
        collections.search(repo, q),
      );
      res.json(CollectionSearchResponseSchema.parse({ items }));
    },
  );

  r.get(
    '/real-estate/collections/deposit-accounts',
    // Cash and bank accounts money is received into or paid out of (receipts, refunds, commissions).
    kit.requireAnyPermission([
      're.collection.create',
      're.cancellation.refund',
      're.commission.approve',
      're.lease.collect',
    ]),
    async (req, res) => {
      const items = await kit.transaction(req, null, (repo) => collections.depositAccounts(repo));
      res.json(DepositAccountsResponseSchema.parse({ items }));
    },
  );

  r.get(
    '/real-estate/collections/recent',
    kit.requirePermission('re.collection.create'),
    async (req, res) => {
      const items = await kit.transaction(req, 're.collection.create', (repo) =>
        collections.recent(repo),
      );
      res.json(RecentCollectionsResponseSchema.parse({ items }));
    },
  );

  r.post(
    '/real-estate/collections/preview',
    kit.requirePermission('re.collection.create'),
    kit.validated({ body: AllocationPreviewRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 're.collection.create', (repo) =>
        collections.preview(repo, body),
      );
      res.json(AllocationPreviewSchema.parse(out));
    }),
  );

  r.post(
    '/real-estate/collections',
    kit.requirePermission('re.collection.create'),
    kit.validated({ body: CreateCollectionRequestSchema }, async ({ body }, req, res) => {
      const key = req.get('Idempotency-Key') ?? null;
      if (key !== null && !IDEMPOTENCY_KEY.test(key))
        throw new AppError('BAD_REQUEST', 'Idempotency-Key: 8–100 letters, digits or - _ . :');
      if (body.allocations && !(await kit.can(req, 're.collection.allocate')))
        throw new AppError('FORBIDDEN', 'You may not allocate receipts by hand');
      const out = await kit.transaction(req, 're.collection.create', (repo) =>
        collections.receive(repo, body, key),
      );
      res
        .status(out.replayed ? 200 : 201)
        .set('Idempotent-Replayed', out.replayed ? 'true' : 'false')
        .json(CollectionDetailSchema.parse(out.detail));
    }),
  );

  r.get(
    '/real-estate/collections/:id',
    kit.requirePermission('re.collection.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 're.collection.read', (repo) =>
        collections.detail(repo, params.id),
      );
      res.json(CollectionDetailSchema.parse(out));
    }),
  );

  r.post(
    '/real-estate/collections/:id/cancel',
    kit.requirePermission('re.collection.cancel'),
    kit.validated(
      { params: Id, body: CancelCollectionRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.collection.cancel', (repo) =>
          collections.cancel(repo, params.id, body),
        );
        res.json(CollectionDetailSchema.parse(out));
      },
    ),
  );
}

const RefundParams = z.object({ id: z.uuid(), refundId: z.uuid() });
const Version = z.object({ version: z.number().int() });

/** Late-fee waivers, cancellations and refunds, transfers, registration, handover (P5-11, P5-12). */
/** Send reminder (P5-17): 201 with what was queued; 422 `no_phone` / `nothing_due` / `sale_not_active`. */
function noticeRoutes(r: Router, notices: NoticeService, kit: RouteKit) {
  r.post(
    '/real-estate/sales/:id/remind',
    kit.requirePermission('re.sale.remind'),
    kit.validated(
      { params: Id, body: SendReminderRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.sale.remind', (repo) =>
          notices.remind(repo, params.id, body.locale),
        );
        res.status(201).json(SendReminderResponseSchema.parse(out));
      },
    ),
  );
}

function afterSaleRoutes(r: Router, after: AfterSaleService, kit: RouteKit) {
  r.post(
    '/real-estate/waivers',
    kit.requirePermission('re.waiver.create'),
    kit.validated({ body: CreateWaiverRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 're.waiver.create', (repo) =>
        after.createWaiver(repo, body),
      );
      res.status(201).json(WaiverSchema.parse(out));
    }),
  );

  r.post(
    '/real-estate/cancellations/preview',
    kit.requirePermission('re.cancellation.create'),
    kit.validated({ body: CancellationPreviewRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 're.cancellation.create', (repo) =>
        after.previewCancellation(repo, body),
      );
      res.json(CancellationPreviewSchema.parse(out));
    }),
  );

  r.post(
    '/real-estate/cancellations',
    kit.requirePermission('re.cancellation.create'),
    kit.validated({ body: CreateCancellationRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 're.cancellation.create', (repo) =>
        after.createCancellation(repo, body),
      );
      res.status(201).json(CancellationDetailSchema.parse(out));
    }),
  );

  r.get(
    '/real-estate/cancellations/:id',
    kit.requirePermission('re.cancellation.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 're.cancellation.read', (repo) =>
        after.cancellationDetail(repo, params.id),
      );
      res.json(CancellationDetailSchema.parse(out));
    }),
  );

  r.post(
    '/real-estate/cancellations/:id/refunds/:refundId/pay',
    kit.requirePermission('re.cancellation.refund'),
    kit.validated(
      { params: RefundParams, body: PayRefundRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.cancellation.refund', (repo) =>
          after.payRefund(repo, params.id, params.refundId, body),
        );
        res.json(CancellationDetailSchema.parse(out));
      },
    ),
  );

  r.post(
    '/real-estate/transfers',
    kit.requirePermission('re.transfer.create'),
    kit.validated({ body: CreateTransferRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 're.transfer.create', (repo) =>
        after.createTransfer(repo, body),
      );
      res.status(201).json(TransferSchema.parse(out));
    }),
  );

  r.post(
    '/real-estate/sales/:id/registration',
    kit.requirePermission('re.registration.create'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 're.registration.create', (repo) =>
        after.startRegistration(repo, params.id),
      );
      res.status(201).json(RegistrationSchema.parse(out));
    }),
  );

  r.patch(
    '/real-estate/registrations/:id',
    kit.requirePermission('re.registration.update'),
    kit.validated(
      { params: Id, body: UpdateRegistrationRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.registration.update', (repo) =>
          after.updateRegistration(repo, params.id, body),
        );
        res.json(RegistrationSchema.parse(out));
      },
    ),
  );

  r.post(
    '/real-estate/registrations/:id/complete',
    kit.requirePermission('re.registration.update'),
    kit.validated({ params: Id, body: Version }, async ({ params, body }, req, res) => {
      const out = await kit.transaction(req, 're.registration.update', (repo) =>
        after.completeRegistration(repo, params.id, body.version),
      );
      res.json(RegistrationSchema.parse(out));
    }),
  );

  r.post(
    '/real-estate/sales/:id/handover',
    kit.requirePermission('re.handover.create'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 're.handover.create', (repo) =>
        after.startHandover(repo, params.id),
      );
      res.status(201).json(HandoverSchema.parse(out));
    }),
  );

  r.patch(
    '/real-estate/handovers/:id',
    kit.requirePermission('re.handover.update'),
    kit.validated(
      { params: Id, body: UpdateHandoverRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.handover.update', (repo) =>
          after.updateHandover(repo, params.id, body),
        );
        res.json(HandoverSchema.parse(out));
      },
    ),
  );
}

const LineParams = z.object({ id: z.uuid(), lineId: z.uuid() });

/** Commissions (P5-13): a commission and paying an earned stage. */
function commissionRoutes(r: Router, commissions: CommissionService, kit: RouteKit) {
  r.get(
    '/real-estate/commissions/:id',
    kit.requirePermission('re.commission.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 're.commission.read', (repo) =>
        commissions.detail(repo, params.id),
      );
      res.json(CommissionDetailSchema.parse(out));
    }),
  );

  r.post(
    '/real-estate/commissions/:id/lines/:lineId/pay',
    kit.requirePermission('re.commission.approve'),
    kit.validated(
      { params: LineParams, body: PayCommissionRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.commission.approve', (repo) =>
          commissions.pay(repo, params.id, params.lineId, body),
        );
        res.json(CommissionDetailSchema.parse(out));
      },
    ),
  );
}

/** Construction (P5-14): overview, recording progress (reaches milestones), the budget. */
function constructionRoutes(r: Router, construction: ConstructionService, kit: RouteKit) {
  r.get(
    '/real-estate/projects/:id/construction',
    kit.requirePermission('re.construction.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 're.construction.read', (repo) =>
        construction.overview(repo, params.id),
      );
      res.json(ConstructionOverviewSchema.parse(out));
    }),
  );

  r.post(
    '/real-estate/projects/:id/progress',
    kit.requirePermission('re.construction.create'),
    kit.validated(
      { params: Id, body: AddProgressRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.construction.create', (repo) =>
          construction.addProgress(repo, params.id, body),
        );
        res.status(201).json(AddProgressResponseSchema.parse(out));
      },
    ),
  );

  r.put(
    '/real-estate/projects/:id/budget',
    kit.requirePermission('re.construction.update'),
    kit.validated(
      { params: Id, body: SetBudgetRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.construction.update', (repo) =>
          construction.setBudget(repo, params.id, body),
        );
        res.json(ConstructionOverviewSchema.parse(out));
      },
    ),
  );
}

const ReceiptParams = z.object({ id: z.uuid(), receiptId: z.uuid() });

/** Rental (P5-15): a lease, its actions, rent receipts. */
function rentalRoutes(r: Router, rental: RentalService, kit: RouteKit) {
  r.get(
    '/real-estate/leases/:id',
    kit.requirePermission('re.lease.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 're.lease.read', (repo) =>
        rental.detail(repo, params.id),
      );
      res.json(LeaseDetailSchema.parse(out));
    }),
  );

  r.post(
    '/real-estate/leases/:id/activate',
    kit.requirePermission('re.lease.update'),
    kit.validated(
      { params: Id, body: LeaseVersionRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.lease.update', (repo) =>
          rental.activate(repo, params.id, body.version),
        );
        res.json(LeaseDetailSchema.parse(out));
      },
    ),
  );

  r.post(
    '/real-estate/leases/:id/bill',
    kit.requirePermission('re.lease.update'),
    kit.validated(
      { params: Id, body: LeaseVersionRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.lease.update', (repo) =>
          rental.bill(repo, params.id, body.version),
        );
        res.json(BillLeaseResponseSchema.parse(out));
      },
    ),
  );

  r.post(
    '/real-estate/leases/:id/end',
    kit.requirePermission('re.lease.update'),
    kit.validated(
      { params: Id, body: EndLeaseRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.lease.update', (repo) =>
          rental.end(repo, params.id, body),
        );
        res.json(LeaseDetailSchema.parse(out));
      },
    ),
  );

  r.post(
    '/real-estate/leases/:id/receipts',
    kit.requirePermission('re.lease.collect'),
    kit.validated(
      { params: Id, body: ReceiveRentRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.lease.collect', (repo) =>
          rental.receive(repo, params.id, body),
        );
        res.status(201).json(LeaseDetailSchema.parse(out));
      },
    ),
  );

  r.post(
    '/real-estate/leases/:id/receipts/:receiptId/cancel',
    kit.requirePermission('re.lease.cancel'),
    kit.validated(
      { params: ReceiptParams, body: CancelRentReceiptRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 're.lease.cancel', (repo) =>
          rental.cancelReceipt(repo, params.id, params.receiptId, body),
        );
        res.json(LeaseDetailSchema.parse(out));
      },
    ),
  );
}
