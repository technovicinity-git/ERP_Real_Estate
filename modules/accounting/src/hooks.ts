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
//     ledger account of the expected type.
import { AppError } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { accAccounts, accLedgerEntries, accVoucherLines, accVouchers } from './schema.js';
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

export function accountingHooks(
  service: AccountingService,
  deps: Pick<AccountingDeps, 'mappingKeys'>,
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
  };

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
      ...(account.type !== declared.accountType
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
    },
    [HOOK_KEYS.post]: async (ctx) => {
      await require(ctx, 'acc.voucher.post');
      await service.postExisting(ctx.repo, ctx.recordId);
    },
    [HOOK_KEYS.reverse]: async (ctx) => {
      await require(ctx, 'acc.voucher.reverse');
      await service.reverse(ctx.repo, ctx.recordId, ctx.comment ?? '');
    },
  };

  return { entityHooks, workflowHooks };
}
