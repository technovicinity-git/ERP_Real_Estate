// Banking endpoints (07 §4, P4-04, P4-05). Bank accounts and cheque books are edited through the
// generic `/e/:entity` API; these are the cheque register's actions and bank reconciliation.
import {
  AppError,
  BankAccountListResponseSchema,
  BounceChequeRequestSchema,
  CancelChequeRequestSchema,
  ChequeListQuerySchema,
  ChequeListResponseSchema,
  ChequeResponseSchema,
  ClearChequeRequestSchema,
  IssueChequeRequestSchema,
  PostStatementLineRequestSchema,
  ReceiveChequeRequestSchema,
  ReconcileRequestSchema,
  ReconciliationResponseSchema,
  SpoilChequeRequestSchema,
  StatementImportRequestSchema,
  StatementImportResponseSchema,
  UnreconcileRequestSchema,
} from '@nexus/contracts';
import { Router } from 'express';
import { z } from 'zod';

import type { BankingService } from './banking.js';
import type { RouteKit } from './routes.js';

const Id = z.object({ id: z.uuid() });
const BankLine = z.object({ id: z.uuid(), lineId: z.uuid() });
const BankStatement = z.object({ id: z.uuid(), statementId: z.uuid() });
const AsOf = z.object({ asOf: z.iso.date().optional() });

function query<T extends z.ZodType>(schema: T, raw: unknown): z.infer<T> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid query', {
      details: parsed.error.issues.map((i) => ({
        path: i.path.join('.'),
        code: i.code,
        message: i.message,
      })),
    });
  }
  return parsed.data;
}

export function bankingRoutes(service: BankingService, kit: RouteKit): Router {
  const r = Router();

  r.get(
    '/accounting/banks',
    kit.requireAnyPermission([
      'acc.bank.read',
      'acc.bank.reconcile',
      'acc.cheque.read',
      'acc.cheque.create',
    ]),
    async (req, res) => {
      const items = await kit.transaction(req, null, (repo) => service.banks(repo));
      res.json(BankAccountListResponseSchema.parse({ items }));
    },
  );

  // ------------------------------------------------------------ cheques (P4-04)

  r.get('/accounting/cheques', kit.requirePermission('acc.cheque.read'), async (req, res) => {
    const filter = query(ChequeListQuerySchema, req.query);
    const items = await kit.transaction(req, 'acc.cheque.read', (repo) =>
      service.list(repo, filter),
    );
    res.json(ChequeListResponseSchema.parse({ items }));
  });

  r.get(
    '/accounting/cheques/:id',
    kit.requirePermission('acc.cheque.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const cheque = await kit.transaction(req, 'acc.cheque.read', (repo) =>
        service.one(repo, params.id),
      );
      res.json(ChequeResponseSchema.parse({ cheque }));
    }),
  );

  r.post(
    '/accounting/cheques/receive',
    kit.requirePermission('acc.cheque.create'),
    kit.validated({ body: ReceiveChequeRequestSchema }, async ({ body }, req, res) => {
      const cheque = await kit.transaction(req, 'acc.cheque.create', (repo) =>
        service.receive(repo, body),
      );
      res.status(201).json(ChequeResponseSchema.parse({ cheque }));
    }),
  );

  r.post(
    '/accounting/cheques/issue',
    kit.requirePermission('acc.cheque.create'),
    kit.validated({ body: IssueChequeRequestSchema }, async ({ body }, req, res) => {
      const cheque = await kit.transaction(req, 'acc.cheque.create', (repo) =>
        service.issue(repo, body),
      );
      res.status(201).json(ChequeResponseSchema.parse({ cheque }));
    }),
  );

  r.post(
    '/accounting/cheques/spoil',
    kit.requirePermission('acc.cheque.cancel'),
    kit.validated({ body: SpoilChequeRequestSchema }, async ({ body }, req, res) => {
      const cheque = await kit.transaction(req, 'acc.cheque.cancel', (repo) =>
        service.spoil(repo, body),
      );
      res.status(201).json(ChequeResponseSchema.parse({ cheque }));
    }),
  );

  r.post(
    '/accounting/cheques/:id/clear',
    kit.requirePermission('acc.cheque.clear'),
    kit.validated(
      { params: Id, body: ClearChequeRequestSchema },
      async ({ params, body }, req, res) => {
        const cheque = await kit.transaction(req, 'acc.cheque.clear', (repo) =>
          service.clear(repo, params.id, body),
        );
        res.json(ChequeResponseSchema.parse({ cheque }));
      },
    ),
  );

  r.post(
    '/accounting/cheques/:id/bounce',
    kit.requirePermission('acc.cheque.bounce'),
    kit.validated(
      { params: Id, body: BounceChequeRequestSchema },
      async ({ params, body }, req, res) => {
        const cheque = await kit.transaction(req, 'acc.cheque.bounce', (repo) =>
          service.bounce(repo, params.id, body),
        );
        res.json(ChequeResponseSchema.parse({ cheque }));
      },
    ),
  );

  r.post(
    '/accounting/cheques/:id/cancel',
    kit.requirePermission('acc.cheque.cancel'),
    kit.validated(
      { params: Id, body: CancelChequeRequestSchema },
      async ({ params, body }, req, res) => {
        const cheque = await kit.transaction(req, 'acc.cheque.cancel', (repo) =>
          service.cancel(repo, params.id, body),
        );
        res.json(ChequeResponseSchema.parse({ cheque }));
      },
    ),
  );

  // ------------------------------------------------------------ reconciliation (P4-05)

  r.get(
    '/accounting/banks/:id/reconciliation',
    kit.requirePermission('acc.bank.reconcile'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const { asOf } = query(AsOf, req.query);
      const out = await kit.transaction(req, 'acc.bank.reconcile', (repo) =>
        service.reconciliation(repo, params.id, asOf),
      );
      res.json(ReconciliationResponseSchema.parse(out));
    }),
  );

  r.post(
    '/accounting/banks/:id/statements',
    kit.requirePermission('acc.bank.reconcile'),
    kit.validated(
      { params: Id, body: StatementImportRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'acc.bank.reconcile', (repo) =>
          service.importStatement(repo, params.id, body),
        );
        res.status(body.commit ? 201 : 200).json(StatementImportResponseSchema.parse(out));
      },
    ),
  );

  r.delete(
    '/accounting/banks/:id/statements/:statementId',
    kit.requirePermission('acc.bank.reconcile'),
    kit.validated({ params: BankStatement }, async ({ params }, req, res) => {
      await kit.transaction(req, 'acc.bank.reconcile', (repo) =>
        service.deleteStatement(repo, params.id, params.statementId),
      );
      res.status(204).end();
    }),
  );

  r.post(
    '/accounting/banks/:id/reconcile',
    kit.requirePermission('acc.bank.reconcile'),
    kit.validated(
      { params: Id, body: ReconcileRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'acc.bank.reconcile', (repo) =>
          service.reconcile(repo, params.id, body.matches),
        );
        res.json(out);
      },
    ),
  );

  r.post(
    '/accounting/banks/:id/unreconcile',
    kit.requirePermission('acc.bank.reconcile'),
    kit.validated(
      { params: Id, body: UnreconcileRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'acc.bank.reconcile', (repo) =>
          service.unreconcile(repo, params.id, body.ledgerEntryIds),
        );
        res.json(out);
      },
    ),
  );

  r.post(
    '/accounting/banks/:id/statement-lines/:lineId/post',
    kit.requirePermission('acc.bank.reconcile'),
    kit.requirePermission('acc.voucher.post'),
    kit.validated(
      { params: BankLine, body: PostStatementLineRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'acc.bank.reconcile', (repo) =>
          service.postStatementLine(repo, params.id, params.lineId, body),
        );
        res.status(201).json(out);
      },
    ),
  );

  return r;
}
