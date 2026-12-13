// Member portal endpoints (§13; P5b-12). Users of kind `member` reach only /auth and /portal
// (erp-api's session guard: /auth and /group-housing/portal); every endpoint reads the signed-in member's own records.
//   GET   /group-housing/portal/home              (gh.portal.account.read)
//   GET   /group-housing/portal/installments      (gh.portal.installments.read)
//   GET   /group-housing/portal/receipts/:id      (gh.portal.installments.read) — own receipts only (404 otherwise)
//   GET   /group-housing/portal/apartment         (gh.portal.apartment.read)
//   GET   /group-housing/portal/progress          (gh.portal.progress.read)
//   GET   /group-housing/portal/account           (gh.portal.account.read)
//   PATCH /group-housing/portal/account           (gh.portal.account.update) — phone, e-mail, address
import {
  PortalAccountSchema,
  PortalApartmentSchema,
  PortalHomeSchema,
  PortalInstallmentsSchema,
  PortalProgressSchema,
  PortalReceiptSchema,
  UpdatePortalAccountRequestSchema,
} from '@nexus/contracts';
import type { Router } from 'express';
import { z } from 'zod';

import type { PortalService } from './portal-service.js';
import type { RouteKit } from './routes.js';

const Id = z.object({ id: z.uuid() });

export function portalRoutes(r: Router, portal: PortalService, kit: RouteKit) {
  const read = (
    path: string,
    permission: string,
    schema: z.ZodType,
    fn: (repo: Parameters<PortalService['home']>[0]) => Promise<unknown>,
  ) =>
    r.get(path, kit.requirePermission(permission), async (req, res) => {
      res.json(schema.parse(await kit.transaction(req, permission, fn)));
    });
  read('/group-housing/portal/home', 'gh.portal.account.read', PortalHomeSchema, (repo) =>
    portal.home(repo),
  );
  read(
    '/group-housing/portal/installments',
    'gh.portal.installments.read',
    PortalInstallmentsSchema,
    (repo) => portal.installmentsView(repo),
  );
  read(
    '/group-housing/portal/apartment',
    'gh.portal.apartment.read',
    PortalApartmentSchema,
    (repo) => portal.apartment(repo),
  );
  read('/group-housing/portal/progress', 'gh.portal.progress.read', PortalProgressSchema, (repo) =>
    portal.progress(repo),
  );
  read('/group-housing/portal/account', 'gh.portal.account.read', PortalAccountSchema, (repo) =>
    portal.account(repo),
  );
  r.get(
    '/group-housing/portal/receipts/:id',
    kit.requirePermission('gh.portal.installments.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'gh.portal.installments.read', (repo) =>
        portal.receipt(repo, params.id),
      );
      res.json(PortalReceiptSchema.parse(out));
    }),
  );
  r.patch(
    '/group-housing/portal/account',
    kit.requirePermission('gh.portal.account.update'),
    kit.validated({ body: UpdatePortalAccountRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'gh.portal.account.update', (repo) =>
        portal.updateAccount(repo, body),
      );
      res.json(PortalAccountSchema.parse(out));
    }),
  );
}
