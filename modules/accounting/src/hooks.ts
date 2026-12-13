// Coded hooks the generic engine calls (P4-02, P4-03, P4-06). Entity hooks (generic CRUD,
// `/e/:entity`) and workflow service hooks (`serviceHook` of the `voucher` workflow). Shapes are
// structural: erp-api's registries accept them as they are.
//   - accounting.voucher: drafts only are edited/deleted; after a save the lines are numbered and
//     checked (all but the balance) and the totals stored;
//   - accounting.voucher.submit / .post / .reverse: submit = postable now; post = ledger + number
//     (needs acc.voucher.post within its amount limit); reverse = reversal voucher (needs
//     acc.voucher.reverse within its limit; the transition's comment is the reason);
//   - accounting.account: type/group/code can't change once the account has ledger entries;
//     an account in use can't be deleted;
//   - accounting.account_mapping: the key is declared by an active module and the account is a
//     ledger account of the expected type;
//   - accounting.bank_account: posts to an active ledger account marked bank; its ledger account
//     is fixed and it can't be deleted once cheques or statements use it;
//   - accounting.cheque_book: a valid leaf range that doesn't overlap another book of the bank;
//     `next_no` is the register's (starts at `first_no`); range start/prefix/bank fixed once a
//     leaf is used, and a used book can't be deleted;
//   - accounting.budget (P4-08): drafts only are edited/deleted; after a save each line's months
//     are spread (or summed) and the total stored; budget.approve = one approved budget per
//     fiscal year (needs acc.budget.approve); a block-mode budget refuses voucher submit/post;
//   - accounting.asset (P4-08): sane amounts and accounts; cost/accounts/method fixed once
//     depreciated; a depreciated or disposed asset can't be deleted.
import { AppError } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';

import type { PeriodEndService } from './period-end.js';
import {
  accAccounts,
  accBankAccounts,
  accBankStatementLines,
  accChequeBooks,
  accCheques,
  accLedgerEntries,
  accVoucherLines,
  accVouchers,
} from './schema.js';
import type { AccountingDeps, AccountingService } from './service.js';

export interface EntityHookContext {
  repo: RepoContext;
  entity: { key: string };
  record: Record<string, unknown>;
  previous: Record<string, unknown> | null;
  changed: string[];
}

export interface EntityHookSet {
  beforeCreate?(ctx: EntityHookContext): Promise<void> | void;
  beforeUpdate?(ctx: EntityHookContext): Promise<void> | void;
  beforeDelete?(ctx: EntityHookContext): Promise<void> | void;
  afterCreate?(ctx: EntityHookContext): Promise<void> | void;
  afterUpdate?(ctx: EntityHookContext): Promise<void> | void;
}

export interface TransitionContext {
  repo: RepoContext;
  entity: string;
  recordId: string;
  record: Record<string, unknown>;
  workflow: string;
  transition: string;
  comment: string | null;
  /** The acting user's permission check (amount limits apply). */
  can?: (
    key: string,
    options?: { amount?: string; record?: Record<string, unknown> },
  ) => Promise<boolean>;
}

export const HOOK_KEYS = {
  voucher: 'accounting.voucher',
  account: 'accounting.account',
  mapping: 'accounting.account_mapping',
  bankAccount: 'accounting.bank_account',
  chequeBook: 'accounting.cheque_book',
  budget: 'accounting.budget',
  asset: 'accounting.asset',
  budgetApprove: 'accounting.budget.approve',
  budgetReopen: 'accounting.budget.reopen',
  submit: 'accounting.voucher.submit',
  post: 'accounting.voucher.post',
  reverse: 'accounting.voucher.reverse',
} as const;

const forbidden = () => new AppError('FORBIDDEN', 'You don’t have permission to do this');

async function require(ctx: TransitionContext, key: string) {
  const amount = typeof ctx.record['amount'] === 'string' ? ctx.record['amount'] : undefined;
  if (ctx.can && !(await ctx.can(key, { record: ctx.record, ...(amount ? { amount } : {}) })))
    throw forbidden();
}

async function accountInUse(repo: RepoContext, accountId: string): Promise<boolean> {
  const [row] = await repo.tx
    .select({ n: sql<number>`1` })
    .from(accLedgerEntries)
    .where(eq(accLedgerEntries.accountId, accountId))
    .limit(1);
  if (row) return true;
  const [line] = await repo.tx
    .select({ n: sql<number>`1` })
    .from(accVoucherLines)
    .innerJoin(accVouchers, eq(accVouchers.id, accVoucherLines.voucherId))
    .where(
      and(
        eq(accVoucherLines.accountId, accountId),
        isNull(accVoucherLines.deletedAt),
        isNull(accVouchers.deletedAt),
      ),
    )
    .limit(1);
  return Boolean(line);
}

const fieldError = (path: string, code: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });
const value = (ctx: EntityHookContext, key: string): unknown =>
  key in ctx.record ? ctx.record[key] : ctx.previous?.[key];
const int = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) ? n : null;
};

async function bankInUse(repo: RepoContext, bankAccountId: string): Promise<boolean> {
  const [cheque] = await repo.tx
    .select({ n: sql<number>`1` })
    .from(accCheques)
    .where(and(eq(accCheques.bankAccountId, bankAccountId), isNull(accCheques.deletedAt)))
    .limit(1);
  if (cheque) return true;
  const [line] = await repo.tx
    .select({ n: sql<number>`1` })
    .from(accBankStatementLines)
    .where(
      and(
        eq(accBankStatementLines.bankAccountId, bankAccountId),
        isNull(accBankStatementLines.deletedAt),
      ),
    )
    .limit(1);
  if (line) return true;
  const [book] = await repo.tx
    .select({ n: sql<number>`1` })
    .from(accChequeBooks)
    .where(and(eq(accChequeBooks.bankAccountId, bankAccountId), isNull(accChequeBooks.deletedAt)))
    .limit(1);
  return Boolean(book);
}

async function bookInUse(repo: RepoContext, bookId: string): Promise<boolean> {
  const [row] = await repo.tx
    .select({ n: sql<number>`1` })
    .from(accCheques)
    .where(and(eq(accCheques.chequeBookId, bookId), isNull(accCheques.deletedAt)))
    .limit(1);
  return Boolean(row);
}

async function checkBankAccount(ctx: EntityHookContext) {
  const accountId = value(ctx, 'account_id');
  if (typeof accountId !== 'string') return; // required check reports it
  const id = ctx.previous?.['id'];
  if (
    typeof id === 'string' &&
    ctx.changed.includes('account_id') &&
    (await bankInUse(ctx.repo, id))
  ) {
    throw fieldError(
      'account_id',
      'bank_in_use',
      'This bank account has cheques or statements: its ledger account is fixed',
    );
  }
  const [account] = await ctx.repo.tx
    .select({
      isGroup: accAccounts.isGroup,
      cashBank: accAccounts.cashBank,
      active: accAccounts.active,
      code: accAccounts.code,
    })
    .from(accAccounts)
    .where(and(eq(accAccounts.id, accountId), isNull(accAccounts.deletedAt)));
  if (!account) return; // the lookup check reports it
  if (account.isGroup || account.cashBank !== 'bank' || !account.active) {
    throw fieldError(
      'account_id',
      'not_bank_account',
      `${account.code} is not an active bank ledger account (cash or bank = Bank)`,
    );
  }
  const [dup] = await ctx.repo.tx
    .select({ name: accBankAccounts.bankName })
    .from(accBankAccounts)
    .where(
      and(
        eq(accBankAccounts.accountId, accountId),
        isNull(accBankAccounts.deletedAt),
        ...(typeof id === 'string' ? [ne(accBankAccounts.id, id)] : []),
      ),
    )
    .limit(1);
  if (dup) {
    throw fieldError(
      'account_id',
      'duplicate',
      `${account.code} already belongs to bank account ${dup.name}`,
    );
  }
}

async function checkChequeBook(ctx: EntityHookContext) {
  const id = typeof ctx.previous?.['id'] === 'string' ? ctx.previous['id'] : null;
  const first = int(value(ctx, 'first_no'));
  const last = int(value(ctx, 'last_no'));
  const bankId = value(ctx, 'bank_account_id');
  const prefix = (value(ctx, 'prefix') as string | null | undefined) ?? '';
  if (first === null || last === null || typeof bankId !== 'string') return;
  if (last < first)
    throw fieldError('last_no', 'range', 'The last leaf must not be before the first');
  if (last - first >= 10_000)
    throw fieldError('last_no', 'range', 'A cheque book has at most 10,000 leaves');
  if (id) {
    const used = await bookInUse(ctx.repo, id);
    const fixed = ['bank_account_id', 'prefix', 'first_no'].filter((k) => ctx.changed.includes(k));
    if (used && fixed.length) {
      throw new AppError(
        'BUSINESS_RULE',
        'Leaves of this cheque book are used: its bank, prefix and first leaf are fixed',
        {
          rule: 'cheque_book_in_use',
          details: fixed.map((path) => ({
            path,
            code: 'cheque_book_in_use',
            message: 'Fixed once used',
          })),
        },
      );
    }
    const next = int(ctx.previous?.['next_no']) ?? first;
    // `next_no` belongs to the register; an unused book restarts at its first leaf.
    ctx.record['next_no'] = used ? next : first;
    if (used && last < next - 1)
      throw fieldError('last_no', 'range', `Leaves up to ${next - 1} are already used`);
  } else {
    ctx.record['next_no'] = first;
  }
  const others = await ctx.repo.tx
    .select({
      prefix: accChequeBooks.prefix,
      first: accChequeBooks.firstNo,
      last: accChequeBooks.lastNo,
    })
    .from(accChequeBooks)
    .where(
      and(
        eq(accChequeBooks.bankAccountId, bankId),
        isNull(accChequeBooks.deletedAt),
        ...(id ? [ne(accChequeBooks.id, id)] : []),
      ),
    );
  const clash = others.find(
    (o) => (o.prefix ?? '') === prefix && o.first <= last && o.last >= first,
  );
  if (clash) {
    throw fieldError(
      'first_no',
      'overlap',
      `Overlaps the cheque book ${clash.prefix ?? ''}${clash.first}–${clash.last} of this bank account`,
    );
  }
}

export function accountingHooks(
  service: AccountingService,
  deps: Pick<AccountingDeps, 'mappingKeys'>,
  periodEnd?: PeriodEndService,
) {
  const onlyDrafts = (ctx: EntityHookContext) => {
    const status = ctx.previous?.['status'];
    if (status && status !== 'draft') {
      throw new AppError('BUSINESS_RULE', 'Only draft vouchers can be changed', {
        rule: 'voucher_not_draft',
      });
    }
  };
  const afterSave = async (ctx: EntityHookContext) => {
    const id = ctx.record['id'];
    if (typeof id === 'string') await service.refreshDraft(ctx.repo, id);
  };

  const entityHooks: Record<string, EntityHookSet> = {
    [HOOK_KEYS.voucher]: {
      beforeCreate: (ctx) => {
        // Drafts start as drafts; numbers, totals and posting come from the service.
        ctx.record['status'] = 'draft';
        ctx.record['doc_no'] = null;
      },
      beforeUpdate: onlyDrafts,
      beforeDelete: onlyDrafts,
      afterCreate: afterSave,
      afterUpdate: afterSave,
    },
    [HOOK_KEYS.account]: {
      beforeUpdate: async (ctx) => {
        const id = ctx.previous?.['id'];
        const locked = ['code', 'account_type', 'is_group'].filter((k) => ctx.changed.includes(k));
        if (typeof id === 'string' && locked.length && (await accountInUse(ctx.repo, id))) {
          throw new AppError(
            'BUSINESS_RULE',
            'This account is used in vouchers: its code, type and group flag are fixed',
            {
              rule: 'account_in_use',
              details: locked.map((path) => ({
                path,
                code: 'account_in_use',
                message: 'Fixed once used',
              })),
            },
          );
        }
        if (ctx.record['parent_id'] && ctx.record['parent_id'] === id) {
          throw new AppError('VALIDATION_FAILED', 'An account cannot be its own parent', {
            details: [{ path: 'parent_id', code: 'self_parent', message: 'Choose another parent' }],
          });
        }
      },
      beforeDelete: async (ctx) => {
        const id = ctx.previous?.['id'];
        if (typeof id === 'string' && (await accountInUse(ctx.repo, id))) {
          throw new AppError(
            'BUSINESS_RULE',
            'This account is used in vouchers: deactivate it instead',
            {
              rule: 'account_in_use',
            },
          );
        }
      },
    },
    [HOOK_KEYS.mapping]: {
      beforeCreate: (ctx) => checkMapping(ctx),
      beforeUpdate: (ctx) => checkMapping(ctx),
    },
    [HOOK_KEYS.bankAccount]: {
      beforeCreate: checkBankAccount,
      beforeUpdate: checkBankAccount,
      beforeDelete: async (ctx) => {
        const id = ctx.previous?.['id'];
        if (typeof id === 'string' && (await bankInUse(ctx.repo, id))) {
          throw new AppError(
            'BUSINESS_RULE',
            'This bank account has cheque books, cheques or statements: deactivate it instead',
            { rule: 'bank_in_use' },
          );
        }
      },
    },
    [HOOK_KEYS.chequeBook]: {
      beforeCreate: checkChequeBook,
      beforeUpdate: checkChequeBook,
      beforeDelete: async (ctx) => {
        const id = ctx.previous?.['id'];
        if (typeof id === 'string' && (await bookInUse(ctx.repo, id))) {
          throw new AppError(
            'BUSINESS_RULE',
            'Leaves of this cheque book are used: deactivate it instead',
            { rule: 'cheque_book_in_use' },
          );
        }
      },
    },
  };

  if (periodEnd) {
    const budgetDraftOnly = (ctx: EntityHookContext) => {
      const status = ctx.previous?.['status'];
      if (status && status !== 'draft') {
        throw new AppError(
          'BUSINESS_RULE',
          'An approved budget can’t be changed: reopen it first',
          {
            rule: 'budget_approved',
          },
        );
      }
    };
    const refresh = async (ctx: EntityHookContext) => {
      const id = ctx.record['id'];
      if (typeof id === 'string') await periodEnd.refreshBudget(ctx.repo, id);
    };
    entityHooks[HOOK_KEYS.budget] = {
      beforeCreate: (ctx) => {
        ctx.record['status'] = 'draft';
      },
      beforeUpdate: budgetDraftOnly,
      beforeDelete: budgetDraftOnly,
      afterCreate: refresh,
      afterUpdate: refresh,
    };
    entityHooks[HOOK_KEYS.asset] = {
      beforeCreate: (ctx) => periodEnd.checkAsset(ctx.repo, ctx.record, null),
      beforeUpdate: (ctx) => periodEnd.checkAsset(ctx.repo, ctx.record, ctx.previous),
      beforeDelete: async (ctx) => {
        const id = ctx.previous?.['id'];
        if (
          ctx.previous?.['status'] === 'disposed' ||
          (typeof id === 'string' && (await periodEnd.assetInUse(ctx.repo, id)))
        ) {
          throw new AppError(
            'BUSINESS_RULE',
            'Depreciation is posted for this asset: dispose of it instead',
            { rule: 'asset_depreciated' },
          );
        }
      },
    };
  }

  async function checkMapping(ctx: EntityHookContext) {
    const raw = ctx.record['mapping_key'] ?? ctx.previous?.['mapping_key'];
    const key = typeof raw === 'string' ? raw : '';
    const declared = deps.mappingKeys().find((m) => m.key === key);
    if (!declared) {
      throw new AppError('VALIDATION_FAILED', `"${key}" is not a posting account any module uses`, {
        details: [
          { path: 'mapping_key', code: 'unknown_mapping_key', message: 'Choose a declared key' },
        ],
      });
    }
    const accountId = ctx.record['account_id'] ?? ctx.previous?.['account_id'];
    const [account] = await ctx.repo.tx
      .select({
        isGroup: accAccounts.isGroup,
        type: accAccounts.accountType,
        code: accAccounts.code,
      })
      .from(accAccounts)
      .where(and(eq(accAccounts.id, String(accountId)), isNull(accAccounts.deletedAt)));
    if (!account) return; // the lookup check reports it
    const details = [
      ...(account.isGroup
        ? [
            {
              path: 'account_id',
              code: 'group_account',
              message: `${account.code} is a group: choose a ledger account`,
            },
          ]
        : []),
      ...(declared.accountType && account.type !== declared.accountType
        ? [
            {
              path: 'account_id',
              code: 'account_type',
              message: `Choose an ${declared.accountType} account`,
            },
          ]
        : []),
    ];
    if (details.length) throw new AppError('VALIDATION_FAILED', details[0]!.message, { details });
  }

  const workflowHooks: Record<string, (ctx: TransitionContext) => Promise<void>> = {
    [HOOK_KEYS.submit]: async (ctx) => {
      await service.assertPostable(ctx.repo, ctx.recordId);
      await periodEnd?.assertWithinBudget(ctx.repo, ctx.recordId);
    },
    [HOOK_KEYS.post]: async (ctx) => {
      await require(ctx, 'acc.voucher.post');
      await periodEnd?.assertWithinBudget(ctx.repo, ctx.recordId);
      await service.postExisting(ctx.repo, ctx.recordId);
    },
    [HOOK_KEYS.reverse]: async (ctx) => {
      await require(ctx, 'acc.voucher.reverse');
      await service.assertReversibleHere(ctx.repo, ctx.recordId);
      await service.reverse(ctx.repo, ctx.recordId, ctx.comment ?? '');
    },
  };
  if (periodEnd) {
    workflowHooks[HOOK_KEYS.budgetApprove] = async (ctx) => {
      await require(ctx, 'acc.budget.approve');
      await periodEnd.approveBudget(ctx.repo, ctx.recordId);
    };
    workflowHooks[HOOK_KEYS.budgetReopen] = async (ctx) => {
      await require(ctx, 'acc.budget.approve');
    };
  }

  return { entityHooks, workflowHooks };
}
