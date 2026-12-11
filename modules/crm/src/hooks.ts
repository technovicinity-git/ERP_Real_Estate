// Coded hooks the generic engine calls for CRM entities (`/e/:entity`, P5-05). Structural shapes:
//   - crm.lead: one live lead per phone number per company (409 DUPLICATE, rule
//     `duplicate_phone`; the database's unique index is the last line of defence); a lost lead
//     says why;
//   - crm.capture_key: keys are made only by the "New key" action (the key is shown once).
import { AppError } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';

import type { CrmService } from './service.js';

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
}

export const CRM_HOOK_KEYS = { lead: 'crm.lead', captureKey: 'crm.capture_key' } as const;

const value = (ctx: EntityHookContext, key: string): unknown =>
  key in ctx.record ? ctx.record[key] : ctx.previous?.[key];

export function crmHooks(service: CrmService): Record<string, EntityHookSet> {
  function checkLost(ctx: EntityHookContext) {
    if (value(ctx, 'status') === 'lost' && !value(ctx, 'lost_reason_id'))
      throw new AppError('VALIDATION_FAILED', 'Say why the lead was lost', {
        details: [{ path: 'lost_reason_id', code: 'required', message: 'Required' }],
      });
  }
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const lead: EntityHookSet = {
    async beforeCreate(ctx) {
      await service.assertUniquePhone(ctx.repo, text(ctx.record['phone']));
      checkLost(ctx);
    },
    async beforeUpdate(ctx) {
      if (ctx.changed.includes('phone'))
        await service.assertUniquePhone(
          ctx.repo,
          text(ctx.record['phone']),
          text(ctx.previous?.['id']),
        );
      if (ctx.changed.includes('status') || ctx.changed.includes('lost_reason_id')) checkLost(ctx);
    },
  };
  const captureKey: EntityHookSet = {
    beforeCreate() {
      throw new AppError('BUSINESS_RULE', 'Make keys with “New key”: the key is shown once', {
        rule: 'key_via_action',
      });
    },
    beforeUpdate(ctx) {
      if (ctx.changed.some((k) => k !== 'label' && k !== 'active' && k !== 'source_id'))
        throw new AppError('BUSINESS_RULE', 'Only the label, source and active can change', {
          rule: 'key_fixed',
        });
    },
  };
  return { [CRM_HOOK_KEYS.lead]: lead, [CRM_HOOK_KEYS.captureKey]: captureKey };
}
