// Entity hooks of group housing (generic CRUD, `/e/:entity`) and the decision workflow hooks:
//   - group_housing.land: a land with reserved/sold units or in a project can't be deleted,
//     and its acquisition type is fixed once it has landowner units;
//   - group_housing.member: created only by registration (duplicate check, member number);
//   - group_housing.group: its land is fixed once it has members; a Group with history can't
//     be deleted;
//   - group_housing.group_decision: one open decision per Group, for a Group with members.
import { AppError } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { ghGroupMembers, ghLandUnits } from './schema.js';
import type { GroupHousingService, TransitionHookContext } from './service.js';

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

export const HOOK_KEYS = {
  land: 'group_housing.land',
  member: 'group_housing.member',
  group: 'group_housing.group',
  decision: 'group_housing.group_decision',
  decisionRecord: 'group_housing.group_decision.record',
  decisionApprove: 'group_housing.group_decision.approve',
} as const;

const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });
const idOf = (ctx: EntityHookContext) => {
  const id = ctx.record['id'] ?? ctx.previous?.['id'];
  return typeof id === 'string' ? id : '';
};

async function count(repo: RepoContext, q: Promise<{ n: number }[]>) {
  void repo;
  const [row] = await q;
  return row?.n ?? 0;
}

export function groupHousingHooks(service: GroupHousingService) {
  const entityHooks: Record<string, EntityHookSet> = {
    [HOOK_KEYS.land]: {
      async beforeUpdate(ctx) {
        if (!ctx.changed.includes('acquisition_type')) return;
        const units = await count(
          ctx.repo,
          ctx.repo.tx
            .select({ n: sql<number>`count(*)::int` })
            .from(ghLandUnits)
            .where(
              and(
                eq(ghLandUnits.landId, idOf(ctx)),
                eq(ghLandUnits.ownerType, 'landowner'),
                isNull(ghLandUnits.deletedAt),
              ),
            ),
        );
        if (units)
          throw rule(
            'owner_units_exist',
            'The land has landowner units: regenerate its units before changing the type',
            'acquisition_type',
          );
      },
      async beforeDelete(ctx) {
        if (ctx.previous?.['project_id'])
          throw rule('land_in_project', 'The land is in a project: it can’t be deleted');
        const used = await count(
          ctx.repo,
          ctx.repo.tx
            .select({ n: sql<number>`count(*)::int` })
            .from(ghLandUnits)
            .where(
              and(
                eq(ghLandUnits.landId, idOf(ctx)),
                isNull(ghLandUnits.deletedAt),
                sql`${ghLandUnits.status} <> 'available'`,
              ),
            ),
        );
        if (used) throw rule('units_in_use', 'Units of this land are reserved or sold');
      },
    },
    [HOOK_KEYS.member]: {
      beforeCreate() {
        throw rule(
          'use_registration',
          'Register members with “Register member”: it checks the person isn’t registered already',
        );
      },
    },
    [HOOK_KEYS.group]: {
      async beforeUpdate(ctx) {
        if (!ctx.changed.includes('land_id')) return;
        const members = await count(
          ctx.repo,
          ctx.repo.tx
            .select({ n: sql<number>`count(*)::int` })
            .from(ghGroupMembers)
            .where(and(eq(ghGroupMembers.groupId, idOf(ctx)), isNull(ghGroupMembers.deletedAt))),
        );
        if (members)
          throw rule(
            'group_has_members',
            'The Group has members: its land can’t change',
            'land_id',
          );
      },
      async beforeDelete(ctx) {
        const members = await count(
          ctx.repo,
          ctx.repo.tx
            .select({ n: sql<number>`count(*)::int` })
            .from(ghGroupMembers)
            .where(and(eq(ghGroupMembers.groupId, idOf(ctx)), isNull(ghGroupMembers.deletedAt))),
        );
        if (members) throw rule('group_has_members', 'The Group has members: it can’t be deleted');
      },
    },
    [HOOK_KEYS.decision]: {
      async beforeCreate(ctx) {
        await service.checkDecision(ctx.repo, ctx.record, null);
      },
      async beforeUpdate(ctx) {
        await service.checkDecision(ctx.repo, { ...ctx.previous, ...ctx.record }, idOf(ctx));
      },
    },
  };
  const workflowHooks: Record<string, (ctx: TransitionHookContext) => Promise<void>> = {
    [HOOK_KEYS.decisionRecord]: (ctx) => service.onDecisionRecorded(ctx),
    [HOOK_KEYS.decisionApprove]: (ctx) => service.onDecisionApproved(ctx),
  };
  return { entityHooks, workflowHooks };
}
