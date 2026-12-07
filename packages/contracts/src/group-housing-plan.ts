// Group housing planning, funding and execution API shapes (08-MODULES/group-housing.md §6–§8,
// §14; P5b-07 … P5b-09; wireframes gh-boq-budget-editor, gh-joint-account-dashboard,
// gh-execution-task-board). All money is a decimal string computed by the server (Decimal).
import { z } from 'zod';

import { BusinessDate } from './dates.js';
import { MoneyString, QuantityString } from './money.js';

/** BOQ / budget categories: each maps to a construction WIP account of the joint account. */
export const BOQ_CATEGORIES = [
  'piling',
  'structure',
  'finishing',
  'lift',
  'generator',
  'amenities',
  'design',
  'other',
] as const;
export type BoqCategory = (typeof BOQ_CATEGORIES)[number];

export const PLAN_STATUSES = ['draft', 'submitted', 'approved', 'superseded', 'rejected'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const DERIVATION_METHODS = ['equal_per_unit', 'by_entitlement_size', 'custom'] as const;
export type DerivationMethod = (typeof DERIVATION_METHODS)[number];
export const ROUNDING_RULES = ['nearest_100', 'none'] as const;

export const TASK_STATUSES = ['planned', 'funded', 'in_progress', 'done', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const OVERRUN_POLICIES = [
  'contingency_first',
  'member_call',
  'company_cover',
  'block',
] as const;
export type OverrunPolicy = (typeof OVERRUN_POLICIES)[number];

export const DEPOSIT_MODES = [
  'cash',
  'cheque',
  'pay_order',
  'bank_transfer',
  'mobile_banking',
] as const;

/** `YYYY-MM` month of an installment. */
export const MonthString = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');

const Named = z.object({ id: z.uuid(), code: z.string(), name: z.string() });
const Ref = z.object({ id: z.uuid(), docNo: z.string() });
const Version = z.object({ version: z.number().int() });

// ---------------------------------------------------------------- planning (P5b-07)

export const BoqItemSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  category: z.enum(BOQ_CATEGORIES),
  code: z.string(),
  description: z.string(),
  unit: z.string(),
  quantity: z.string(),
  rate: z.string(),
  /** quantity × rate (server, Decimal, 2 places). */
  amount: z.string(),
  /** Against the version it was based on. */
  change: z.enum(['added', 'changed', 'same']).nullable(),
});
export type BoqItem = z.infer<typeof BoqItemSchema>;

export const BudgetLineSchema = z.object({
  category: z.enum(BOQ_CATEGORIES),
  boqAmount: z.string(),
  contingencyPct: z.string(),
  contingency: z.string(),
  total: z.string(),
  lines: z.number().int(),
});
export type BudgetLine = z.infer<typeof BudgetLineSchema>;

export const PlanDiffSchema = z.object({
  against: z.object({ id: z.uuid(), versionNo: z.number().int() }),
  categories: z.array(
    z.object({
      category: z.enum(BOQ_CATEGORIES),
      before: z.string(),
      after: z.string(),
      delta: z.string(),
      added: z.number().int(),
      removed: z.number().int(),
      changed: z.number().int(),
    }),
  ),
  lines: z.array(
    z.object({
      category: z.enum(BOQ_CATEGORIES),
      code: z.string(),
      description: z.string(),
      kind: z.enum(['added', 'removed', 'changed']),
      quantityBefore: z.string().nullable(),
      quantityAfter: z.string().nullable(),
      rateBefore: z.string().nullable(),
      rateAfter: z.string().nullable(),
      amountBefore: z.string().nullable(),
      amountAfter: z.string().nullable(),
    }),
  ),
  totalBefore: z.string(),
  totalAfter: z.string(),
  delta: z.string(),
  /** Percent change of the budget, 1 decimal (null when the earlier total is zero). */
  deltaPct: z.string().nullable(),
});
export type PlanDiff = z.infer<typeof PlanDiffSchema>;

export const PlanVersionSummarySchema = z.object({
  id: z.uuid(),
  versionNo: z.number().int(),
  status: z.enum(PLAN_STATUSES),
  changeReason: z.string().nullable(),
  budgetTotal: z.string().nullable(),
  submittedAt: z.string().nullable(),
  approvedOn: z.string().nullable(),
});
export type PlanVersionSummary = z.infer<typeof PlanVersionSummarySchema>;

export const PlanVersionDetailSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  versionNo: z.number().int(),
  status: z.enum(PLAN_STATUSES),
  project: Named,
  changeReason: z.string().nullable(),
  basedOn: z.object({ id: z.uuid(), versionNo: z.number().int() }).nullable(),
  /** The budget agreed (entered); reconciled when it equals BOQ + contingency. */
  budgetTotal: z.string().nullable(),
  boqTotal: z.string(),
  contingencyTotal: z.string(),
  /** Σ BOQ + Σ contingency. */
  computedTotal: z.string(),
  reconciled: z.boolean(),
  /** budgetTotal − computedTotal (zero when reconciled; null without a budget). */
  difference: z.string().nullable(),
  items: z.array(BoqItemSchema),
  budget: z.array(BudgetLineSchema),
  diff: PlanDiffSchema.nullable(),
  submittedBy: z.string().nullable(),
  submittedAt: z.string().nullable(),
  approvedBy: z.string().nullable(),
  approvedOn: z.string().nullable(),
  reviewComment: z.string().nullable(),
  updatedAt: z.string(),
});
export type PlanVersionDetail = z.infer<typeof PlanVersionDetailSchema>;
export const PlanVersionResponseSchema = z.object({ plan: PlanVersionDetailSchema });

export const CreatePlanVersionRequestSchema = z.object({
  changeReason: z.string().trim().max(500).nullish(),
  /** Copy the lines of the approved version (a revision); default true when one exists. */
  copyApproved: z.boolean().default(true),
});
export type CreatePlanVersionRequest = z.input<typeof CreatePlanVersionRequestSchema>;

export const UpdatePlanVersionRequestSchema = z.object({
  version: z.number().int(),
  budgetTotal: MoneyString.nullish(),
  changeReason: z.string().trim().max(500).nullish(),
});
export type UpdatePlanVersionRequest = z.input<typeof UpdatePlanVersionRequestSchema>;

const Text = (max: number) => z.string().trim().min(1).max(max);

/** One BOQ line saved on blur (row-level autosave; `version` of the line when it exists). */
export const SaveBoqItemRequestSchema = z.object({
  id: z.uuid().nullish(),
  version: z.number().int().nullish(),
  category: z.enum(BOQ_CATEGORIES),
  code: Text(20),
  description: Text(300),
  unit: Text(20),
  quantity: QuantityString.refine((v) => !v.startsWith('-'), 'Not negative'),
  rate: MoneyString.refine((v) => !v.startsWith('-'), 'Not negative'),
});
export type SaveBoqItemRequest = z.input<typeof SaveBoqItemRequestSchema>;

export const DeleteBoqItemRequestSchema = Version;

export const Pct = z
  .string()
  .regex(/^\d{1,2}(\.\d{1,2})?$/, 'A percent like 5 or 7.5')
  .refine((v) => Number(v) <= 50, 'At most 50%');

export const SaveBudgetRequestSchema = z.object({
  version: z.number().int(),
  lines: z
    .array(z.object({ category: z.enum(BOQ_CATEGORIES), contingencyPct: Pct }))
    .min(1)
    .max(BOQ_CATEGORIES.length),
});
export type SaveBudgetRequest = z.input<typeof SaveBudgetRequestSchema>;

export const SubmitPlanRequestSchema = z.object({
  version: z.number().int(),
  changeReason: z.string().trim().max(500).nullish(),
});
export const ApprovePlanRequestSchema = z.object({
  version: z.number().int(),
  comment: z.string().trim().max(500).nullish(),
});
export const RejectPlanRequestSchema = z.object({
  version: z.number().int(),
  comment: z.string().trim().min(3).max(500),
});

export const MilestoneSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  name: z.string(),
  nameBn: z.string().nullable(),
  plannedDate: BusinessDate,
  reachedOn: z.string().nullable(),
  tasks: z.number().int(),
});
export type Milestone = z.infer<typeof MilestoneSchema>;

export const SaveMilestoneRequestSchema = z.object({
  version: z.number().int().nullish(),
  name: Text(160),
  nameBn: z.string().trim().max(160).nullish(),
  plannedDate: BusinessDate,
  reachedOn: BusinessDate.nullish(),
});
export type SaveMilestoneRequest = z.input<typeof SaveMilestoneRequestSchema>;

export const InstallmentPlanSummarySchema = z.object({
  id: z.uuid(),
  planVersionNo: z.number().int(),
  method: z.enum(DERIVATION_METHODS),
  rounding: z.enum(ROUNDING_RULES),
  startMonth: MonthString,
  tenureMonths: z.number().int(),
  fundingTotal: z.string(),
  fundsHeld: z.string(),
  derivedOn: z.string(),
});
export type InstallmentPlanSummary = z.infer<typeof InstallmentPlanSummarySchema>;

export const PlanningOverviewSchema = z.object({
  project: Named,
  versions: z.array(PlanVersionSummarySchema),
  approved: PlanVersionSummarySchema.nullable(),
  open: PlanVersionSummarySchema.nullable(),
  installmentPlan: InstallmentPlanSummarySchema.nullable(),
  milestones: z.array(MilestoneSchema),
  rosterActive: z.number().int(),
});
export type PlanningOverview = z.infer<typeof PlanningOverviewSchema>;

export const DeriveInstallmentsRequestSchema = z.object({
  startMonth: MonthString,
  tenureMonths: z.number().int().min(1).max(240),
  method: z.enum(DERIVATION_METHODS),
  rounding: z.enum(ROUNDING_RULES).default('nearest_100'),
  /** Money held besides the members' installments (default: the joint account's balance at the first derivation, the earlier plan's figure on a revision). */
  fundsHeld: MoneyString.nullish(),
  /** `custom`: weight per roster member (missing = 0). */
  weights: z.record(z.uuid(), z.string().regex(/^\d{1,8}(\.\d{1,4})?$/)).nullish(),
});
export type DeriveInstallmentsRequest = z.input<typeof DeriveInstallmentsRequestSchema>;

export const DerivationPreviewSchema = z.object({
  planVersion: z.object({ id: z.uuid(), versionNo: z.number().int() }),
  budget: z.string(),
  fundsHeld: z.string(),
  /** Installments already fixed (months before the start, or paid): kept as they are. */
  keptTotal: z.string(),
  keptMonths: z.number().int(),
  fundingTotal: z.string(),
  method: z.enum(DERIVATION_METHODS),
  rounding: z.enum(ROUNDING_RULES),
  startMonth: MonthString,
  tenureMonths: z.number().int(),
  members: z.array(
    z.object({
      rosterId: z.uuid(),
      memberNo: z.string(),
      name: z.string(),
      units: z.number().int(),
      weight: z.string(),
      share: z.string(),
      monthly: z.string(),
      last: z.string(),
    }),
  ),
  months: z.array(z.object({ month: MonthString, total: z.string() })),
  /** Σ every new installment = fundingTotal (exact). */
  sum: z.string(),
});
export type DerivationPreview = z.infer<typeof DerivationPreviewSchema>;

// ---------------------------------------------------------------- funding (P5b-08)

export const ReconciliationCheckSchema = z.object({
  key: z.enum(['a', 'b', 'c']),
  ok: z.boolean(),
  expected: z.string(),
  actual: z.string(),
  difference: z.string(),
  items: z.array(
    z.object({
      kind: z.enum([
        'deposit_without_voucher',
        'voucher_without_deposit',
        'amount_mismatch',
        'other_movement',
        'no_member',
      ]),
      ref: z.string(),
      amount: z.string(),
      date: z.string().nullable(),
    }),
  ),
});
export const ReconciliationRunSchema = z.object({
  id: z.uuid(),
  runAt: z.string(),
  trigger: z.enum(['job', 'user']),
  status: z.enum(['balanced', 'difference']),
  checks: z.array(ReconciliationCheckSchema),
});
export type ReconciliationRun = z.infer<typeof ReconciliationRunSchema>;
export const ReconciliationListSchema = z.object({ items: z.array(ReconciliationRunSchema) });

export const FundBookRefSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  closedAt: z.string().nullable(),
});

export const FundingDashboardSchema = z.object({
  project: Named,
  book: FundBookRefSchema,
  asOf: z.string(),
  balance: z.string(),
  bank: z.string(),
  cash: z.string(),
  committed: z.string(),
  committedTasks: z.number().int(),
  available: z.string(),
  runway: z.object({
    /** Months, 1 decimal; null when nothing is planned in the next 3 months. */
    months: z.string().nullable(),
    capped: z.boolean(),
    monthlySpend: z.string(),
  }),
  month: z.object({
    month: MonthString,
    expected: z.string(),
    paid: z.string(),
    membersPaid: z.number().int(),
    membersDue: z.number().int(),
    overdueMembers: z.number().int(),
  }),
  avgMonthlyCollection: z.string(),
  hasPlan: z.boolean(),
  chart: z.array(z.object({ month: MonthString, expected: z.string(), paid: z.string() })),
  reconciliation: ReconciliationRunSchema.nullable(),
  movements: z.array(
    z.object({
      date: z.string(),
      kind: z.enum(['deposit', 'expense', 'transfer', 'other']),
      text: z.string(),
      amount: z.string(),
      voucherNo: z.string().nullable(),
    }),
  ),
  showMemberAmounts: z.boolean(),
});
export type FundingDashboard = z.infer<typeof FundingDashboardSchema>;

export const DepositOptionsSchema = z.object({
  book: FundBookRefSchema,
  accounts: z.array(Named),
  members: z.array(
    z.object({
      rosterId: z.uuid(),
      memberNo: z.string(),
      name: z.string(),
      phone: z.string().nullable(),
      units: z.number().int(),
      /** Installments due up to this month not yet paid. */
      due: z.string(),
    }),
  ),
});
export type DepositOptions = z.infer<typeof DepositOptionsSchema>;

export const RecordDepositRequestSchema = z
  .object({
    rosterId: z.uuid(),
    date: BusinessDate,
    amount: MoneyString,
    mode: z.enum(DEPOSIT_MODES),
    accountId: z.uuid(),
    chequeNo: z.string().trim().max(30).nullish(),
    chequeDate: BusinessDate.nullish(),
    bankName: z.string().trim().max(120).nullish(),
    referenceNo: z.string().trim().max(60).nullish(),
    remarks: z.string().trim().max(500).nullish(),
  })
  .refine((v) => (v.mode !== 'cheque' && v.mode !== 'pay_order') || !!v.chequeNo?.trim(), {
    message: 'Enter the cheque or pay order number',
    path: ['chequeNo'],
  });
export type RecordDepositRequest = z.input<typeof RecordDepositRequestSchema>;

export const DepositSchema = z.object({
  id: z.uuid(),
  docNo: z.string(),
  date: BusinessDate,
  amount: z.string(),
  mode: z.enum(DEPOSIT_MODES),
  member: z.object({ rosterId: z.uuid(), memberNo: z.string(), name: z.string() }),
  status: z.enum(['received', 'cancelled']),
  voucher: Ref.nullable(),
  allocations: z.array(z.object({ month: MonthString, amount: z.string() })),
  /** Paid in advance of any installment (allocated as installments fall due). */
  unallocated: z.string(),
  cancelReason: z.string().nullable(),
});
export type Deposit = z.infer<typeof DepositSchema>;
export const DepositResponseSchema = z.object({ deposit: DepositSchema });
export const CancelDepositRequestSchema = z.object({ reason: z.string().trim().min(3).max(500) });

export const CollectionGridSchema = z.object({
  project: Named,
  year: z.number().int(),
  months: z.array(MonthString),
  method: z.enum(DERIVATION_METHODS).nullable(),
  rows: z.array(
    z.object({
      rosterId: z.uuid(),
      memberNo: z.string(),
      name: z.string(),
      units: z.number().int(),
      cells: z.array(
        z.object({
          month: MonthString,
          expected: z.string(),
          paid: z.string(),
          state: z.enum(['none', 'paid', 'partial', 'due', 'overdue', 'future']),
        }),
      ),
      expected: z.string(),
      paid: z.string(),
    }),
  ),
  totals: z.array(z.object({ month: MonthString, expected: z.string(), paid: z.string() })),
});
export type CollectionGrid = z.infer<typeof CollectionGridSchema>;

export const MemberLedgerSchema = z.object({
  project: Named,
  member: z.object({
    rosterId: z.uuid(),
    memberNo: z.string(),
    name: z.string(),
    phone: z.string().nullable(),
    units: z.number().int(),
    status: z.string(),
  }),
  summary: z.object({
    scheduled: z.string(),
    dueToDate: z.string(),
    paid: z.string(),
    overdue: z.string(),
    advance: z.string(),
  }),
  /** Statement: the member's sub-ledger on member deposits in the joint account. */
  entries: z.array(
    z.object({
      date: z.string(),
      docNo: z.string(),
      narration: z.string().nullable(),
      debit: z.string(),
      credit: z.string(),
      balance: z.string(),
    }),
  ),
  /** The ledger agrees with the deposit records (reconciled against the roster record). */
  agrees: z.boolean(),
  schedule: z.array(
    z.object({
      month: MonthString,
      amount: z.string(),
      paid: z.string(),
      kind: z.enum(['plan', 'overrun_call']),
    }),
  ),
  deposits: z.array(DepositSchema),
});
export type MemberLedger = z.infer<typeof MemberLedgerSchema>;

// ---------------------------------------------------------------- execution (P5b-09)

export const TaskCardSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  name: z.string(),
  category: z.enum(BOQ_CATEGORIES),
  milestone: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  plannedStart: z.string(),
  plannedEnd: z.string(),
  plannedCost: z.string(),
  /** Approved overrun cover added to the planned cost. */
  covered: z.string(),
  spent: z.string(),
  /** planned + covered − spent, never below zero. */
  remaining: z.string(),
  status: z.enum(TASK_STATUSES),
  fundedOn: z.string().nullable(),
  startedOn: z.string().nullable(),
  completedOn: z.string().nullable(),
  /** Planned and short of money: available < remaining. */
  short: z.string().nullable(),
  overrun: z.object({ amount: z.string(), pending: z.boolean(), blocked: z.boolean() }).nullable(),
});
export type TaskCard = z.infer<typeof TaskCardSchema>;

export const SpendByCategorySchema = z.object({
  category: z.enum(BOQ_CATEGORIES),
  boq: z.string(),
  budget: z.string(),
  contingency: z.string(),
  contingencyUsed: z.string(),
  planned: z.string(),
  actual: z.string(),
});
export type SpendByCategory = z.infer<typeof SpendByCategorySchema>;

export const TaskBoardSchema = z.object({
  project: Named,
  book: FundBookRefSchema,
  balance: z.string(),
  committed: z.string(),
  available: z.string(),
  policy: z.enum(OVERRUN_POLICIES),
  tasks: z.array(TaskCardSchema),
  milestones: z.array(MilestoneSchema),
  spend: z.array(SpendByCategorySchema),
});
export type TaskBoard = z.infer<typeof TaskBoardSchema>;

export const SaveTaskRequestSchema = z
  .object({
    version: z.number().int().nullish(),
    name: Text(160),
    category: z.enum(BOQ_CATEGORIES),
    milestoneId: z.uuid().nullish(),
    plannedStart: BusinessDate,
    plannedEnd: BusinessDate,
    plannedCost: MoneyString.refine((v) => !v.startsWith('-'), 'Not negative'),
  })
  .refine((v) => v.plannedEnd >= v.plannedStart, {
    message: 'Ends on or after the start',
    path: ['plannedEnd'],
  });
export type SaveTaskRequest = z.input<typeof SaveTaskRequestSchema>;

export const TaskMoveRequestSchema = z.object({
  version: z.number().int(),
  date: BusinessDate.nullish(),
  reason: z.string().trim().max(500).nullish(),
});
export type TaskMoveRequest = z.input<typeof TaskMoveRequestSchema>;

export const TaskExpenseSchema = z.object({
  id: z.uuid(),
  date: BusinessDate,
  amount: z.string(),
  description: z.string(),
  billRef: z.string().nullable(),
  party: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  account: Named.nullable(),
  status: z.enum(['posted', 'cancelled']),
  voucher: Ref.nullable(),
});
export type TaskExpense = z.infer<typeof TaskExpenseSchema>;

export const OverrunCoverSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  amount: z.string(),
  policy: z.enum(OVERRUN_POLICIES),
  status: z.enum(['pending', 'approved', 'rejected']),
  reason: z.string(),
  /** What approving posts / creates (shown before approving). */
  postings: z.array(
    z.object({
      book: z.enum(['company', 'fund', 'memo']),
      debit: z.string(),
      credit: z.string(),
      amount: z.string(),
    }),
  ),
  requestedAt: z.string(),
  decidedAt: z.string().nullable(),
  comment: z.string().nullable(),
  result: z.string().nullable(),
});
export type OverrunCover = z.infer<typeof OverrunCoverSchema>;

export const TaskDetailSchema = z.object({
  task: TaskCardSchema,
  expenses: z.array(TaskExpenseSchema),
  checks: z.array(
    z.object({
      checkedAt: z.string(),
      remaining: z.string(),
      available: z.string(),
      ok: z.boolean(),
    }),
  ),
  covers: z.array(OverrunCoverSchema),
  policy: z.enum(OVERRUN_POLICIES),
  /** Contingency of the task's category not yet drawn. */
  contingencyLeft: z.string(),
  accounts: z.array(Named),
});
export type TaskDetail = z.infer<typeof TaskDetailSchema>;

export const FundTaskResultSchema = z.object({
  detail: TaskDetailSchema,
  check: z.object({ remaining: z.string(), available: z.string(), after: z.string() }),
});

export const AddExpenseRequestSchema = z.object({
  date: BusinessDate,
  amount: MoneyString,
  description: Text(300),
  billRef: z.string().trim().max(60).nullish(),
  partyId: z.uuid().nullish(),
  accountId: z.uuid(),
});
export type AddExpenseRequest = z.input<typeof AddExpenseRequestSchema>;

export const CancelExpenseRequestSchema = z.object({ reason: z.string().trim().min(3).max(500) });

export const RequestOverrunCoverSchema = z.object({
  amount: MoneyString,
  reason: Text(500),
});
export type RequestOverrunCover = z.input<typeof RequestOverrunCoverSchema>;
export const DecideOverrunRequestSchema = z.object({
  version: z.number().int(),
  comment: z.string().trim().max(500).nullish(),
});
export type DecideOverrunRequest = z.input<typeof DecideOverrunRequestSchema>;
