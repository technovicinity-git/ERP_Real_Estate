// Defaults & replacement, lottery & allocation and project closure endpoints (§9, §10;
// P5b-10, P5b-11).
// Replacement (gh.replacement.*, gh.settlement.update, gh.transfer_checklist.complete):
//   GET  /group-housing/projects/:id/defaulters                 board (flags refreshed)
//   POST /group-housing/projects/:id/replacements/preview       settlement preview
//   POST /group-housing/projects/:id/replacements               save draft
//   GET|PATCH /group-housing/replacements/:id
//   POST /group-housing/replacements/:id/submit|approve|reject|cancel|refunds|checklist
// Lottery & allocation (gh.lottery.*, gh.allocation.*):
//   GET  /group-housing/projects/:id/inventory                  apartments vs entitlements
//   GET  /group-housing/projects/:id/allocation                 draws + allocation register
//   POST /group-housing/projects/:id/draws                      new draw
//   GET  /group-housing/draws/:id
//   POST /group-housing/draws/:id/commit|run|reveal|verify|redraw
//   POST /group-housing/allocations/:id/handover
// Closure (gh.closure.*):
//   GET  /group-housing/projects/:id/closure   POST …/closure/sign-off   POST …/closure/close
import {
  AllocationOverviewSchema,
  ChecklistTickRequestSchema,
  CloseProjectRequestSchema,
  ClosureCheckSchema,
  CommitDrawRequestSchema,
  DefaultersResponseSchema,
  DrawResponseSchema,
  HandoverRequestSchema,
  InventoryCheckSchema,
  PaySettlementRefundRequestSchema,
  RedrawRequestSchema,
  ReplacementDecisionSchema,
  ReplacementInputSchema,
  ReplacementPreviewSchema,
  ReplacementResponseSchema,
  RunDrawRequestSchema,
  SignOffRequestSchema,
  VerificationSchema,
  VerifyDrawRequestSchema,
} from '@nexus/contracts';
import type { Router } from 'express';
import { z } from 'zod';

import type { LotteryService } from './lottery-service.js';
import type { ReplacementService } from './replacement-service.js';
import type { RouteKit } from './routes.js';

const Id = z.object({ id: z.uuid() });
const Version = z.object({ version: z.number().int() });

export interface AllocRouteServices {
  replacements: ReplacementService;
  lottery: LotteryService;
}

export function allocRoutes(r: Router, s: AllocRouteServices, kit: RouteKit) {
  const { replacements, lottery } = s;
  const rep = (x: unknown) => ReplacementResponseSchema.parse({ replacement: x });
  const draw = (x: unknown) => DrawResponseSchema.parse({ draw: x });

  r.get(
    '/group-housing/projects/:id/defaulters',
    kit.requirePermission('gh.replacement.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'gh.replacement.read', (repo) =>
        replacements.defaulters(repo, params.id),
      );
      res.json(DefaultersResponseSchema.parse(out));
    }),
  );
  r.post(
    '/group-housing/projects/:id/replacements/preview',
    kit.requirePermission('gh.replacement.create'),
    kit.validated(
      { params: Id, body: ReplacementInputSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.replacement.create', (repo) =>
          replacements.preview(repo, params.id, body),
        );
        res.json(ReplacementPreviewSchema.parse(out));
      },
    ),
  );
  r.post(
    '/group-housing/projects/:id/replacements',
    kit.requirePermission('gh.replacement.create'),
    kit.validated(
      { params: Id, body: ReplacementInputSchema },
      async ({ params, body }, req, res) => {
        res
          .status(201)
          .json(
            rep(
              await kit.transaction(req, 'gh.replacement.create', (repo) =>
                replacements.create(repo, params.id, body),
              ),
            ),
          );
      },
    ),
  );
  r.get(
    '/group-housing/replacements/:id',
    kit.requirePermission('gh.replacement.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      res.json(
        rep(
          await kit.transaction(req, 'gh.replacement.read', (repo) =>
            replacements.detail(repo, params.id),
          ),
        ),
      );
    }),
  );
  r.patch(
    '/group-housing/replacements/:id',
    kit.requirePermission('gh.replacement.update'),
    kit.validated(
      { params: Id, body: ReplacementInputSchema.and(Version) },
      async ({ params, body }, req, res) => {
        res.json(
          rep(
            await kit.transaction(req, 'gh.replacement.update', (repo) =>
              replacements.update(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );
  const decide = (
    path: string,
    permission: string,
    fn: 'submit' | 'approve' | 'reject' | 'cancel',
  ) =>
    r.post(
      `/group-housing/replacements/:id/${path}`,
      kit.requirePermission(permission),
      kit.validated(
        { params: Id, body: ReplacementDecisionSchema },
        async ({ params, body }, req, res) => {
          res.json(
            rep(
              await kit.transaction(req, permission, (repo) =>
                replacements[fn](repo, params.id, body),
              ),
            ),
          );
        },
      ),
    );
  decide('submit', 'gh.replacement.submit', 'submit');
  decide('approve', 'gh.replacement.approve', 'approve');
  decide('reject', 'gh.replacement.approve', 'reject');
  decide('cancel', 'gh.replacement.update', 'cancel');
  r.post(
    '/group-housing/replacements/:id/refunds',
    kit.requirePermission('gh.settlement.update'),
    kit.validated(
      { params: Id, body: PaySettlementRefundRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          rep(
            await kit.transaction(req, 'gh.settlement.update', (repo) =>
              replacements.payRefund(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );
  r.post(
    '/group-housing/replacements/:id/checklist',
    kit.requirePermission('gh.transfer_checklist.complete'),
    kit.validated(
      { params: Id, body: ChecklistTickRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          rep(
            await kit.transaction(req, 'gh.transfer_checklist.complete', (repo) =>
              replacements.tick(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );

  // ---------------------------------------------------------------- lottery & allocation
  r.get(
    '/group-housing/projects/:id/inventory',
    kit.requirePermission('gh.lottery.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      res.json(
        InventoryCheckSchema.parse(
          await kit.transaction(req, 'gh.lottery.read', (repo) =>
            lottery.inventory(repo, params.id),
          ),
        ),
      );
    }),
  );
  r.get(
    '/group-housing/projects/:id/allocation',
    kit.requirePermission('gh.allocation.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      res.json(
        AllocationOverviewSchema.parse(
          await kit.transaction(req, 'gh.allocation.read', (repo) =>
            lottery.overview(repo, params.id),
          ),
        ),
      );
    }),
  );
  r.post(
    '/group-housing/projects/:id/draws',
    kit.requirePermission('gh.lottery.prepare'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      res
        .status(201)
        .json(
          draw(
            await kit.transaction(req, 'gh.lottery.prepare', (repo) =>
              lottery.prepare(repo, params.id),
            ),
          ),
        );
    }),
  );
  r.get(
    '/group-housing/draws/:id',
    kit.requirePermission('gh.lottery.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      res.json(
        draw(
          await kit.transaction(req, 'gh.lottery.read', (repo) => lottery.detail(repo, params.id)),
        ),
      );
    }),
  );
  r.post(
    '/group-housing/draws/:id/commit',
    kit.requirePermission('gh.lottery.prepare'),
    kit.validated(
      { params: Id, body: CommitDrawRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          draw(
            await kit.transaction(req, 'gh.lottery.prepare', (repo) =>
              lottery.commit(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );
  r.post(
    '/group-housing/draws/:id/run',
    kit.requirePermission('gh.lottery.draw'),
    kit.validated(
      { params: Id, body: RunDrawRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          draw(
            await kit.transaction(req, 'gh.lottery.draw', (repo) =>
              lottery.run(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );
  r.post(
    '/group-housing/draws/:id/reveal',
    kit.requirePermission('gh.lottery.draw'),
    kit.validated({ params: Id, body: Version }, async ({ params, body }, req, res) => {
      res.json(
        draw(
          await kit.transaction(req, 'gh.lottery.draw', (repo) =>
            lottery.reveal(repo, params.id, body),
          ),
        ),
      );
    }),
  );
  r.post(
    '/group-housing/draws/:id/verify',
    kit.requirePermission('gh.lottery.read'),
    kit.validated(
      { params: Id, body: VerifyDrawRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          VerificationSchema.parse(
            await kit.transaction(req, 'gh.lottery.read', (repo) =>
              lottery.verify(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );
  r.post(
    '/group-housing/draws/:id/redraw',
    kit.requirePermission('gh.lottery.redraw'),
    kit.validated({ params: Id, body: RedrawRequestSchema }, async ({ params, body }, req, res) => {
      res
        .status(201)
        .json(
          draw(
            await kit.transaction(req, 'gh.lottery.redraw', (repo) =>
              lottery.redraw(repo, params.id, body),
            ),
          ),
        );
    }),
  );
  r.post(
    '/group-housing/allocations/:id/handover',
    kit.requirePermission('gh.allocation.update'),
    kit.validated(
      { params: Id, body: HandoverRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          AllocationOverviewSchema.parse(
            await kit.transaction(req, 'gh.allocation.update', (repo) =>
              lottery.handover(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );

  // ---------------------------------------------------------------- closure
  r.get(
    '/group-housing/projects/:id/closure',
    kit.requirePermission('gh.closure.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      res.json(
        ClosureCheckSchema.parse(
          await kit.transaction(req, 'gh.closure.read', (repo) => lottery.closure(repo, params.id)),
        ),
      );
    }),
  );
  r.post(
    '/group-housing/projects/:id/closure/sign-off',
    kit.requirePermission('gh.closure.update'),
    kit.validated(
      { params: Id, body: SignOffRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          ClosureCheckSchema.parse(
            await kit.transaction(req, 'gh.closure.update', (repo) =>
              lottery.signOff(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );
  r.post(
    '/group-housing/projects/:id/closure/close',
    kit.requirePermission('gh.closure.update'),
    kit.validated({ params: Id, body: CloseProjectRequestSchema }, async ({ params }, req, res) => {
      res.json(
        ClosureCheckSchema.parse(
          await kit.transaction(req, 'gh.closure.update', (repo) => lottery.close(repo, params.id)),
        ),
      );
    }),
  );
}
