// Planning, funding and execution endpoints of group housing (§6–§8; P5b-07 … P5b-09).
// Planning (gh.plan.*, gh.installment_plan.derive):
//   GET  /group-housing/projects/:id/planning                         versions, plan, milestones
//   POST /group-housing/projects/:id/plan-versions                    new version (gh.plan.edit)
//   GET  /group-housing/plan-versions/:id                             editor (gh.plan.read)
//   PATCH /group-housing/plan-versions/:id                            budget, change reason
//   POST /group-housing/plan-versions/:id/items                       one BOQ line (autosave)
//   POST /group-housing/plan-versions/:id/items/:itemId/delete
//   POST /group-housing/plan-versions/:id/budget                      contingency %
//   POST /group-housing/plan-versions/:id/copy-base                   lines of the base version
//   POST /group-housing/plan-versions/:id/submit|approve|reject
//   POST /group-housing/projects/:id/installment-plan/preview|(derive)
//   POST /group-housing/projects/:id/milestones[/:milestoneId[/delete]]
// Funding (gh.deposit.*, gh.reconcile.run; the user also needs access to the fund book):
//   GET  /group-housing/projects/:id/funding                          dashboard
//   GET  /group-housing/projects/:id/deposits/options
//   POST /group-housing/projects/:id/deposits
//   GET  /group-housing/deposits/:id   POST /group-housing/deposits/:id/cancel
//   GET  /group-housing/projects/:id/collection?year=YYYY             monthly grid
//   GET  /group-housing/projects/:id/ledger/:rosterId                 member ledger
//   POST /group-housing/projects/:id/reconcile   GET .../reconciliations
// Execution (gh.task.*, gh.expense.*, gh.overrun.approve):
//   GET  /group-housing/projects/:id/board   POST /group-housing/projects/:id/tasks
//   GET|PATCH /group-housing/tasks/:id
//   POST /group-housing/tasks/:id/fund|start|complete|unfund|cancel
//   POST /group-housing/tasks/:id/expenses[/:expenseId/cancel]
//   POST /group-housing/tasks/:id/overrun   POST /group-housing/overruns/:id/approve|reject
import {
  AddExpenseRequestSchema,
  ApprovePlanRequestSchema,
  CancelDepositRequestSchema,
  CancelExpenseRequestSchema,
  CollectionGridSchema,
  CreatePlanVersionRequestSchema,
  DecideOverrunRequestSchema,
  DeleteBoqItemRequestSchema,
  DepositOptionsSchema,
  DepositResponseSchema,
  DerivationPreviewSchema,
  DeriveInstallmentsRequestSchema,
  FundingDashboardSchema,
  FundTaskResultSchema,
  MemberLedgerSchema,
  MilestoneSchema,
  PlanningOverviewSchema,
  PlanVersionResponseSchema,
  ReconciliationListSchema,
  ReconciliationRunSchema,
  RecordDepositRequestSchema,
  RejectPlanRequestSchema,
  RequestOverrunCoverSchema,
  SaveBoqItemRequestSchema,
  SaveBudgetRequestSchema,
  SaveMilestoneRequestSchema,
  SaveTaskRequestSchema,
  SubmitPlanRequestSchema,
  TaskBoardSchema,
  TaskDetailSchema,
  TaskMoveRequestSchema,
  UpdatePlanVersionRequestSchema,
} from '@nexus/contracts';
import { type Router } from 'express';
import { z } from 'zod';

import type { ExecutionService } from './execution-service.js';
import type { FundingService } from './funding-service.js';
import type { PlanningService } from './planning-service.js';
import type { RouteKit } from './routes.js';

const Id = z.object({ id: z.uuid() });
const Item = z.object({ id: z.uuid(), itemId: z.uuid() });
const Milestone = z.object({ id: z.uuid(), milestoneId: z.uuid() });
const Roster = z.object({ id: z.uuid(), rosterId: z.uuid() });
const Expense = z.object({ id: z.uuid(), expenseId: z.uuid() });
const Year = z.coerce.number().int().min(2000).max(2100);

export interface PlanRouteServices {
  planning: PlanningService;
  funding: FundingService;
  execution: ExecutionService;
}

export function planRoutes(r: Router, s: PlanRouteServices, kit: RouteKit) {
  const { planning, funding, execution } = s;
  const plan = (out: Awaited<ReturnType<PlanningService['detail']>>) =>
    PlanVersionResponseSchema.parse({ plan: out });

  r.get(
    '/group-housing/projects/:id/planning',
    kit.requirePermission('gh.plan.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'gh.plan.read', (repo) =>
        planning.overview(repo, params.id),
      );
      res.json(PlanningOverviewSchema.parse(out));
    }),
  );
  r.post(
    '/group-housing/projects/:id/plan-versions',
    kit.requirePermission('gh.plan.edit'),
    kit.validated(
      { params: Id, body: CreatePlanVersionRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.plan.edit', (repo) =>
          planning.createVersion(repo, params.id, body),
        );
        res.status(201).json(plan(out));
      },
    ),
  );
  r.get(
    '/group-housing/plan-versions/:id',
    kit.requirePermission('gh.plan.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      res.json(
        plan(
          await kit.transaction(req, 'gh.plan.read', (repo) => planning.detail(repo, params.id)),
        ),
      );
    }),
  );
  r.patch(
    '/group-housing/plan-versions/:id',
    kit.requirePermission('gh.plan.edit'),
    kit.validated(
      { params: Id, body: UpdatePlanVersionRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          plan(
            await kit.transaction(req, 'gh.plan.edit', (repo) =>
              planning.update(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );
  r.post(
    '/group-housing/plan-versions/:id/items',
    kit.requirePermission('gh.plan.edit'),
    kit.validated(
      { params: Id, body: SaveBoqItemRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          plan(
            await kit.transaction(req, 'gh.plan.edit', (repo) =>
              planning.saveItem(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );
  r.post(
    '/group-housing/plan-versions/:id/items/:itemId/delete',
    kit.requirePermission('gh.plan.edit'),
    kit.validated(
      { params: Item, body: DeleteBoqItemRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          plan(
            await kit.transaction(req, 'gh.plan.edit', (repo) =>
              planning.deleteItem(repo, params.id, params.itemId, body),
            ),
          ),
        );
      },
    ),
  );
  r.post(
    '/group-housing/plan-versions/:id/budget',
    kit.requirePermission('gh.plan.edit'),
    kit.validated(
      { params: Id, body: SaveBudgetRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          plan(
            await kit.transaction(req, 'gh.plan.edit', (repo) =>
              planning.saveBudget(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );
  r.post(
    '/group-housing/plan-versions/:id/copy-base',
    kit.requirePermission('gh.plan.edit'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      res.json(
        plan(
          await kit.transaction(req, 'gh.plan.edit', (repo) => planning.copyBase(repo, params.id)),
        ),
      );
    }),
  );
  r.post(
    '/group-housing/plan-versions/:id/submit',
    kit.requirePermission('gh.plan.submit'),
    kit.validated(
      { params: Id, body: SubmitPlanRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          plan(
            await kit.transaction(req, 'gh.plan.submit', (repo) =>
              planning.submit(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );
  r.post(
    '/group-housing/plan-versions/:id/approve',
    kit.requirePermission('gh.plan.approve'),
    kit.validated(
      { params: Id, body: ApprovePlanRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          plan(
            await kit.transaction(req, 'gh.plan.approve', (repo) =>
              planning.approve(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );
  r.post(
    '/group-housing/plan-versions/:id/reject',
    kit.requirePermission('gh.plan.approve'),
    kit.validated(
      { params: Id, body: RejectPlanRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          plan(
            await kit.transaction(req, 'gh.plan.approve', (repo) =>
              planning.reject(repo, params.id, body),
            ),
          ),
        );
      },
    ),
  );
  r.post(
    '/group-housing/projects/:id/installment-plan/preview',
    kit.requirePermission('gh.installment_plan.derive'),
    kit.validated(
      { params: Id, body: DeriveInstallmentsRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.installment_plan.derive', (repo) =>
          planning.preview(repo, params.id, body),
        );
        res.json(DerivationPreviewSchema.parse(out));
      },
    ),
  );
  r.post(
    '/group-housing/projects/:id/installment-plan',
    kit.requirePermission('gh.installment_plan.derive'),
    kit.validated(
      { params: Id, body: DeriveInstallmentsRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.installment_plan.derive', (repo) =>
          planning.derive(repo, params.id, body),
        );
        res.status(201).json(PlanningOverviewSchema.parse(out));
      },
    ),
  );
  const milestones = z.object({ items: z.array(MilestoneSchema) });
  r.post(
    '/group-housing/projects/:id/milestones',
    kit.requirePermission('gh.plan.edit'),
    kit.validated(
      { params: Id, body: SaveMilestoneRequestSchema },
      async ({ params, body }, req, res) => {
        const items = await kit.transaction(req, 'gh.plan.edit', (repo) =>
          planning.saveMilestone(repo, params.id, null, body),
        );
        res.status(201).json(milestones.parse({ items }));
      },
    ),
  );
  r.post(
    '/group-housing/projects/:id/milestones/:milestoneId',
    kit.requirePermission('gh.plan.edit'),
    kit.validated(
      { params: Milestone, body: SaveMilestoneRequestSchema },
      async ({ params, body }, req, res) => {
        const items = await kit.transaction(req, 'gh.plan.edit', (repo) =>
          planning.saveMilestone(repo, params.id, params.milestoneId, body),
        );
        res.json(milestones.parse({ items }));
      },
    ),
  );
  r.post(
    '/group-housing/projects/:id/milestones/:milestoneId/delete',
    kit.requirePermission('gh.plan.edit'),
    kit.validated({ params: Milestone }, async ({ params }, req, res) => {
      const items = await kit.transaction(req, 'gh.plan.edit', (repo) =>
        planning.deleteMilestone(repo, params.id, params.milestoneId),
      );
      res.json(milestones.parse({ items }));
    }),
  );

  // ---------------------------------------------------------------- funding
  r.get(
    '/group-housing/projects/:id/funding',
    kit.requirePermission('gh.deposit.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'gh.deposit.read', (repo) =>
        funding.dashboard(repo, params.id),
      );
      res.json(FundingDashboardSchema.parse(out));
    }),
  );
  r.get(
    '/group-housing/projects/:id/deposits/options',
    kit.requirePermission('gh.deposit.create'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'gh.deposit.create', (repo) =>
        funding.depositOptions(repo, params.id),
      );
      res.json(DepositOptionsSchema.parse(out));
    }),
  );
  r.post(
    '/group-housing/projects/:id/deposits',
    kit.requirePermission('gh.deposit.create'),
    kit.validated(
      { params: Id, body: RecordDepositRequestSchema },
      async ({ params, body }, req, res) => {
        const deposit = await kit.transaction(req, 'gh.deposit.create', (repo) =>
          funding.record(repo, params.id, body),
        );
        res.status(201).json(DepositResponseSchema.parse({ deposit }));
      },
    ),
  );
  r.get(
    '/group-housing/deposits/:id',
    kit.requirePermission('gh.deposit.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const deposit = await kit.transaction(req, 'gh.deposit.read', (repo) =>
        funding.depositView(repo, params.id),
      );
      res.json(DepositResponseSchema.parse({ deposit }));
    }),
  );
  r.post(
    '/group-housing/deposits/:id/cancel',
    kit.requirePermission('gh.deposit.cancel'),
    kit.validated(
      { params: Id, body: CancelDepositRequestSchema },
      async ({ params, body }, req, res) => {
        const deposit = await kit.transaction(req, 'gh.deposit.cancel', (repo) =>
          funding.cancel(repo, params.id, body),
        );
        res.json(DepositResponseSchema.parse({ deposit }));
      },
    ),
  );
  r.get(
    '/group-housing/projects/:id/collection',
    kit.requirePermission('gh.deposit.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const parsed = Year.safeParse(req.query['year']);
      const year = parsed.success ? parsed.data : new Date().getUTCFullYear();
      const out = await kit.transaction(req, 'gh.deposit.read', (repo) =>
        funding.collection(repo, params.id, year),
      );
      res.json(CollectionGridSchema.parse(out));
    }),
  );
  r.get(
    '/group-housing/projects/:id/ledger/:rosterId',
    kit.requirePermission('gh.deposit.read'),
    kit.validated({ params: Roster }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'gh.deposit.read', (repo) =>
        funding.ledger(repo, params.id, params.rosterId),
      );
      res.json(MemberLedgerSchema.parse(out));
    }),
  );
  r.post(
    '/group-housing/projects/:id/reconcile',
    kit.requirePermission('gh.reconcile.run'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'gh.reconcile.run', (repo) =>
        funding.reconcile(repo, params.id),
      );
      res.status(201).json(ReconciliationRunSchema.parse(out));
    }),
  );
  r.get(
    '/group-housing/projects/:id/reconciliations',
    kit.requirePermission('gh.deposit.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'gh.deposit.read', (repo) =>
        funding.reconciliations(repo, params.id),
      );
      res.json(ReconciliationListSchema.parse(out));
    }),
  );

  // ---------------------------------------------------------------- execution
  const detail = (out: unknown) => TaskDetailSchema.parse(out);
  r.get(
    '/group-housing/projects/:id/board',
    kit.requirePermission('gh.task.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'gh.task.read', (repo) =>
        execution.board(repo, params.id),
      );
      res.json(TaskBoardSchema.parse(out));
    }),
  );
  r.post(
    '/group-housing/projects/:id/tasks',
    kit.requirePermission('gh.task.create'),
    kit.validated(
      { params: Id, body: SaveTaskRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.task.create', (repo) =>
          execution.saveTask(repo, params.id, null, body),
        );
        res.status(201).json(detail(out));
      },
    ),
  );
  r.get(
    '/group-housing/tasks/:id',
    kit.requirePermission('gh.task.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      res.json(
        detail(
          await kit.transaction(req, 'gh.task.read', (repo) => execution.detail(repo, params.id)),
        ),
      );
    }),
  );
  r.patch(
    '/group-housing/tasks/:id',
    kit.requirePermission('gh.task.update'),
    kit.validated(
      { params: Id, body: SaveTaskRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.task.update', (repo) =>
          execution.updateTask(repo, params.id, body),
        );
        res.json(detail(out));
      },
    ),
  );
  r.post(
    '/group-housing/tasks/:id/fund',
    kit.requirePermission('gh.task.fund'),
    kit.validated(
      { params: Id, body: TaskMoveRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.task.fund', (repo) =>
          execution.fund(repo, params.id, body),
        );
        res.json(FundTaskResultSchema.parse(out));
      },
    ),
  );
  for (const move of ['start', 'complete', 'unfund', 'cancel'] as const)
    r.post(
      `/group-housing/tasks/:id/${move}`,
      kit.requirePermission('gh.task.update'),
      kit.validated(
        { params: Id, body: TaskMoveRequestSchema },
        async ({ params, body }, req, res) => {
          const out = await kit.transaction(req, 'gh.task.update', (repo) =>
            execution[move](repo, params.id, body),
          );
          res.json(detail(out));
        },
      ),
    );
  r.post(
    '/group-housing/tasks/:id/expenses',
    kit.requirePermission('gh.expense.create'),
    kit.validated(
      { params: Id, body: AddExpenseRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.expense.create', (repo) =>
          execution.addExpense(repo, params.id, body),
        );
        res.status(201).json(detail(out));
      },
    ),
  );
  r.post(
    '/group-housing/tasks/:id/expenses/:expenseId/cancel',
    kit.requirePermission('gh.expense.delete'),
    kit.validated(
      { params: Expense, body: CancelExpenseRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.expense.delete', (repo) =>
          execution.cancelExpense(repo, params.id, params.expenseId, body),
        );
        res.json(detail(out));
      },
    ),
  );
  r.post(
    '/group-housing/tasks/:id/overrun',
    kit.requirePermission('gh.task.update'),
    kit.validated(
      { params: Id, body: RequestOverrunCoverSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.task.update', (repo) =>
          execution.requestCover(repo, params.id, body),
        );
        res.status(201).json(detail(out));
      },
    ),
  );
  r.post(
    '/group-housing/overruns/:id/approve',
    kit.requirePermission('gh.overrun.approve'),
    kit.validated(
      { params: Id, body: DecideOverrunRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.overrun.approve', (repo) =>
          execution.approveCover(repo, params.id, body),
        );
        res.json(detail(out));
      },
    ),
  );
  r.post(
    '/group-housing/overruns/:id/reject',
    kit.requirePermission('gh.overrun.approve'),
    kit.validated(
      { params: Id, body: DecideOverrunRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'gh.overrun.approve', (repo) =>
          execution.rejectCover(repo, params.id, body),
        );
        res.json(detail(out));
      },
    ),
  );
}
