// Coded hooks the generic engine calls for payments entities (`/e/:entity`, P8-04, P8-05):
// payment links, gateway transactions and settlements are made by the service only (the link's
// token, the gateway's answers, the settlement's posting); a link's note may be edited. Workflow
// service hooks: cancelling a link, cancelling a settlement.
import type { RepoContext } from '@nexus/db';

import { ENTITIES, rule, type TransitionHookContext } from './common.js';
import type { PaymentService } from './service.js';

export interface EntityHookContext {
  repo: RepoContext;
  entity: { key: string };
  record: Record<string, unknown>;
  previous: Record<string, unknown> | null;
  changed: string[];
  children?: Record<string, Record<string, unknown>[]>;
}

export interface EntityHookSet {
  beforeCreate?(ctx: EntityHookContext): Promise<void> | void;
  beforeUpdate?(ctx: EntityHookContext): Promise<void> | void;
  beforeDelete?(ctx: EntityHookContext): Promise<void> | void;
}

export const WORKFLOW_HOOKS = {
  linkCancel: 'payments_sslcommerz.link.cancel',
  settlementCancel: 'payments_sslcommerz.settlement.cancel',
} as const;

export function paymentHooks(payments: PaymentService) {
  const fromScreen = (what: string) => () => {
    throw rule('made_by_system', `${what} is made from its screen, not this form`);
  };
  const kept = (what: string) => () => {
    throw rule('not_deleted', `${what} is kept (cancel it instead)`);
  };
  const link: EntityHookSet = {
    beforeCreate: fromScreen('A payment link'),
    beforeUpdate: (ctx) => payments.checkLinkEdit(ctx.changed),
    beforeDelete: kept('A payment link'),
  };
  const transaction: EntityHookSet = {
    beforeCreate: fromScreen('A gateway transaction'),
    beforeUpdate: fromScreen('A gateway transaction'),
    beforeDelete: kept('A gateway transaction'),
  };
  const settlement: EntityHookSet = {
    beforeCreate: fromScreen('A settlement'),
    beforeUpdate: (ctx) => {
      if (ctx.changed.some((c) => c !== 'note' && c !== 'status' && c !== 'cancel_reason'))
        throw rule('settlement_fixed', 'A posted settlement is not changed: cancel it');
    },
    beforeDelete: kept('A settlement'),
  };
  return {
    entityHooks: {
      [ENTITIES.link]: link,
      [ENTITIES.transaction]: transaction,
      [ENTITIES.settlement]: settlement,
    } satisfies Record<string, EntityHookSet>,
    workflowHooks: {
      [WORKFLOW_HOOKS.linkCancel]: (ctx: TransitionHookContext) => payments.onLinkCancel(ctx),
      [WORKFLOW_HOOKS.settlementCancel]: (ctx: TransitionHookContext) =>
        payments.onSettlementCancel(ctx),
    },
  };
}
