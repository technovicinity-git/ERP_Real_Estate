// Payments endpoints (07 §4 "Payments", P8-04, P8-05).
// Staff (`/api/v1/payments/*`): the gateway set-up and its connection test, making a payment
// link, checking a transaction with the gateway, previewing and importing a settlement report.
// Public (`/api/v1/public/payments/*`, no sign-in; limited per client IP): the pay page of a link,
// starting a payment, the gateway's IPN and the browser's return (form posts; the return sends
// the browser on to the ERP's result page), and the result of an attempt.
import {
  AppError,
  CreatePayLinkSchema,
  PayLinkCreatedSchema,
  PaymentGatewaySchema,
  PaymentGatewayTestSchema,
  PayTransactionCheckSchema,
  PublicPayPageSchema,
  PublicPayResultSchema,
  PublicPayStartSchema,
  SavePaymentGatewaySchema,
  SettlementImportedSchema,
  SettlementImportSchema,
  SettlementPreviewRequestSchema,
  SettlementPreviewSchema,
} from '@nexus/contracts';
import type { RepoContext, Transaction } from '@nexus/db';
import express, { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

import type { PaymentService, SheetData } from './service.js';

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

/** Public plumbing (structural; erp-api's `publicKit`). */
export interface PublicKit {
  inTenant<T>(fn: (tx: Transaction, tenantId: string) => Promise<T>): Promise<T>;
  hit(key: string, windowSeconds: number): Promise<number>;
  meta(req: Request): { ip: string; userAgent: string | null; requestId: string | null };
}

/** Reads an uploaded CSV / XLSX the user may see (erp-api's import reader). */
export type SheetReader = (req: Request, fileId: string) => Promise<SheetData>;

const Id = z.object({ id: z.uuid() });
/** Requests per minute per client IP on the public pay endpoints. */
export const PUBLIC_LIMITS = { page: 60, start: 10, gateway: 300 } as const;

export function paymentRoutes(
  service: PaymentService,
  kit: RouteKit,
  sheets?: SheetReader,
): Router {
  const r = Router();

  r.get(
    '/payments/gateway',
    kit.requirePermission('pay.gateway.read'),
    kit.validated({}, async (_input, req, res) => {
      const out = await kit.transaction(req, 'pay.gateway.read', async (repo) => {
        const view = await service.gatewayView(repo);
        if (view.configured) return view;
        return { ...view, ...(await service.gatewayDefaults(repo)) };
      });
      res.json(PaymentGatewaySchema.parse(out));
    }),
  );

  r.put(
    '/payments/gateway',
    kit.requirePermission('pay.gateway.update'),
    kit.validated({ body: SavePaymentGatewaySchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'pay.gateway.update', (repo) =>
        service.saveGateway(repo, body),
      );
      res.json(PaymentGatewaySchema.parse(out));
    }),
  );

  r.post(
    '/payments/gateway/test',
    kit.requirePermission('pay.gateway.update'),
    kit.validated({}, async (_input, req, res) => {
      const out = await kit.transaction(req, 'pay.gateway.update', (repo) =>
        service.testGateway(repo),
      );
      res.json(PaymentGatewayTestSchema.parse(out));
    }),
  );

  r.post(
    '/payments/links',
    kit.requirePermission('pay.link.send'),
    kit.validated({ body: CreatePayLinkSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'pay.link.send', (repo) =>
        service.createLink(repo, body),
      );
      res.status(201).json(PayLinkCreatedSchema.parse(out));
    }),
  );

  r.post(
    '/payments/transactions/:id/check',
    kit.requirePermission('pay.transaction.check'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'pay.transaction.check', (repo) =>
        service.check(repo, params.id),
      );
      res.json(PayTransactionCheckSchema.parse(out));
    }),
  );

  const sheet = async (req: Request, fileId: string) => {
    if (!sheets) throw new AppError('BAD_REQUEST', 'Imports are not available');
    return sheets(req, fileId);
  };

  r.post(
    '/payments/settlements/preview',
    kit.requirePermission('pay.settlement.import'),
    kit.validated({ body: SettlementPreviewRequestSchema }, async ({ body }, req, res) => {
      const data = await sheet(req, body.fileId);
      const out = await kit.transaction(req, 'pay.settlement.import', (repo) =>
        service.settlementPreview(repo, data, body.mapping),
      );
      res.json(SettlementPreviewSchema.parse(out));
    }),
  );

  r.post(
    '/payments/settlements',
    kit.requirePermission('pay.settlement.import'),
    kit.validated({ body: SettlementImportSchema }, async ({ body }, req, res) => {
      const data = await sheet(req, body.fileId);
      const out = await kit.transaction(req, 'pay.settlement.import', (repo) =>
        service.importSettlement(repo, data, body),
      );
      res.status(201).json(SettlementImportedSchema.parse(out));
    }),
  );

  return r;
}

const Token = z.object({ token: z.string().min(1).max(100) });

export function paymentPublicRoutes(service: PaymentService, kit: PublicKit): Router {
  const r = Router();
  // The gateway posts its IPN and the browser's return as forms.
  const form = express.urlencoded({ extended: false, limit: '64kb' });

  const limit = async (req: Request, what: keyof typeof PUBLIC_LIMITS) => {
    const ip = kit.meta(req).ip;
    if ((await kit.hit(`rl:pay-${what}:ip:${ip}`, 60)) > PUBLIC_LIMITS[what]) {
      throw new AppError('RATE_LIMITED', 'Too many requests; try again in a minute');
    }
  };
  const base = (tx: Transaction, tenantId: string, req: Request): RepoContext => ({
    tx,
    tenantId,
    companyId: null,
    companyIds: [],
    userId: null,
    meta: kit.meta(req),
  });

  r.get('/payments/links/:token', async (req, res) => {
    await limit(req, 'page');
    const { token } = Token.parse(req.params);
    const out = await kit.inTenant((tx, tenantId) =>
      service.publicPage(base(tx, tenantId, req), token),
    );
    res.json(PublicPayPageSchema.parse(out));
  });

  r.post('/payments/links/:token/start', async (req, res) => {
    await limit(req, 'start');
    const { token } = Token.parse(req.params);
    const out = await kit.inTenant((tx, tenantId) => service.start(base(tx, tenantId, req), token));
    res.json(PublicPayStartSchema.parse({ redirectUrl: out.redirectUrl }));
  });

  r.post('/payments/sslcommerz/ipn', form, async (req, res) => {
    await limit(req, 'gateway');
    const body = (req.body ?? {}) as Record<string, unknown>;
    await kit.inTenant((tx, tenantId) => service.notify(base(tx, tenantId, req), body, 'ipn'));
    res.type('text/plain').send('OK');
  });

  const back = async (req: Request, res: Response) => {
    await limit(req, 'gateway');
    const result = z.enum(['success', 'fail', 'cancel']).parse(req.params['result']);
    const body = {
      ...(req.query as Record<string, unknown>),
      ...((req.body ?? {}) as Record<string, unknown>),
    };
    const url = await kit.inTenant(async (tx, tenantId) => {
      const repo = base(tx, tenantId, req);
      const t = await service.notify(repo, body, result);
      return service.returnUrl(repo, t);
    });
    res.redirect(303, url ?? '/pay/result');
  };
  r.post('/payments/sslcommerz/return/:result', form, back);
  r.get('/payments/sslcommerz/return/:result', back);

  r.get('/payments/result/:tranId', async (req, res) => {
    await limit(req, 'page');
    const tranId = z.string().max(40).parse(req.params['tranId']);
    const out = await kit.inTenant((tx, tenantId) =>
      service.publicResult(base(tx, tenantId, req), tranId),
    );
    res.json(PublicPayResultSchema.parse(out));
  });

  return r;
}
