// Fund books and inter-book transfers (accounting.md §1.1, P5b-01, 07 §4).
//   GET  /accounting/books                          books the user works in (company + fund)
//   GET  /accounting/books/:id/accounts             postable accounts of a book + defaults
//   GET  /accounting/inter-book-transfers           paid from or received into this book
//   POST /accounting/inter-book-transfers           draft (acc.inter_book_transfer.create)
//   GET  /accounting/inter-book-transfers/:id
//   POST /accounting/inter-book-transfers/:id/approve   posts both vouchers (…approve)
//   POST /accounting/inter-book-transfers/:id/cancel    drafts only (…cancel)
import {
  ApproveInterBookTransferRequestSchema,
  BookAccountsResponseSchema,
  BookListResponseSchema,
  CancelInterBookTransferRequestSchema,
  CreateInterBookTransferRequestSchema,
  InterBookTransferListQuerySchema,
  InterBookTransferListResponseSchema,
  InterBookTransferResponseSchema,
} from '@nexus/contracts';
import { Router } from 'express';
import { z } from 'zod';

import type { FundBookService } from './fund-books.js';
import type { RouteKit } from './routes.js';

const Id = z.object({ id: z.uuid() });
const READ = ['acc.inter_book_transfer.read', 'acc.inter_book_transfer.create'];

export function fundBookRoutes(service: FundBookService, kit: RouteKit): Router {
  const r = Router();

  r.get(
    '/accounting/books',
    kit.requireAnyPermission([...READ, 'acc.account.read', 'acc.voucher.read']),
    async (req, res) => {
      const items = await kit.transaction(req, null, (repo) => service.books(repo));
      res.json(BookListResponseSchema.parse({ items }));
    },
  );

  r.get(
    '/accounting/books/:id/accounts',
    kit.requirePermission('acc.inter_book_transfer.create'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, null, (repo) => service.bookAccounts(repo, params.id));
      res.json(BookAccountsResponseSchema.parse(out));
    }),
  );

  r.get('/accounting/inter-book-transfers', kit.requireAnyPermission(READ), async (req, res) => {
    const query = InterBookTransferListQuerySchema.parse(req.query);
    const items = await kit.transaction(req, null, (repo) => service.list(repo, query));
    res.json(InterBookTransferListResponseSchema.parse({ items }));
  });

  r.post(
    '/accounting/inter-book-transfers',
    kit.requirePermission('acc.inter_book_transfer.create'),
    kit.validated({ body: CreateInterBookTransferRequestSchema }, async ({ body }, req, res) => {
      const transfer = await kit.transaction(req, 'acc.inter_book_transfer.create', (repo) =>
        service.create(repo, body),
      );
      res.status(201).json(InterBookTransferResponseSchema.parse({ transfer }));
    }),
  );

  r.get(
    '/accounting/inter-book-transfers/:id',
    kit.requireAnyPermission(READ),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const transfer = await kit.transaction(req, null, (repo) => service.get(repo, params.id));
      res.json(InterBookTransferResponseSchema.parse({ transfer }));
    }),
  );

  r.post(
    '/accounting/inter-book-transfers/:id/approve',
    kit.requirePermission('acc.inter_book_transfer.approve'),
    kit.validated(
      { params: Id, body: ApproveInterBookTransferRequestSchema },
      async ({ params, body }, req, res) => {
        const transfer = await kit.transaction(req, 'acc.inter_book_transfer.approve', (repo) =>
          service.approve(repo, params.id, { version: body.version }),
        );
        res.json(InterBookTransferResponseSchema.parse({ transfer }));
      },
    ),
  );

  r.post(
    '/accounting/inter-book-transfers/:id/cancel',
    kit.requirePermission('acc.inter_book_transfer.cancel'),
    kit.validated(
      { params: Id, body: CancelInterBookTransferRequestSchema },
      async ({ params, body }, req, res) => {
        const transfer = await kit.transaction(req, 'acc.inter_book_transfer.cancel', (repo) =>
          service.cancel(repo, params.id, body),
        );
        res.json(InterBookTransferResponseSchema.parse({ transfer }));
      },
    ),
  );

  return r;
}
