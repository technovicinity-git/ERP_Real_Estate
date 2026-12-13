// Entity hooks of group housing (generic CRUD, `/e/:entity`) and the decision workflow hooks:
//   - group_housing.land: a land with reserved/sold units or in a project can't be deleted,
//     and its acquisition type is fixed once it has landowner units;
//   - group_housing.member: created only by registration (duplicate check, member number);
//   - group_housing.group: its land is fixed once it has members; a Group with history can't
//     be deleted;
//   - group_housing.group_decision: one open decision per Group, for a Group with members;
//   - unit sales and their payments: made on the sale screens only (read-only here);
//   - project requirements: one per group project;
//   - committees: of a group project; every seat is held by an active member of that
//     project's roster (`not_on_roster`; a DB trigger is the backstop), one holder per office
//     seat; registering needs at least one seat and stamps the registration date.
import { AppError, toBusinessDate } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import {
  ghCommittees,
  ghCommitteeSeats,
  ghGroupMembers,
  ghLandUnits,
  ghProjectRequirements,
  ghRoster,
} from './schema.js';
import type { GroupHousingService, TransitionHookContext } from './service.js';

export interface EntityHookContext {
  repo: RepoContext;
  entity: { key: string };
  record: Record<string, unknown>;
  previous: Record<string, unknown> | null;
  changed: string[];
  /** Child table rows the request writes, by table field key (absent = unchanged). */
  children?: Record<string, Record<string, unknown>[]>;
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
  unitSale: 'group_housing.unit_sale',
  unitSalePayment: 'group_housing.unit_sale_payment',
  requirement: 'group_housing.project_requirement',
  committee: 'group_housing.committee',
  committeeRegister: 'group_housing.committee.register',
  settlement: 'group_housing.settlement',
  allocation: 'group_housing.allocation',
  deposit: 'group_housing.deposit',
} as const;

/** Seats one person holds at a time (any number of plain `member` seats). */
const OFFICE_SEATS = new Set(['chairman', 'vice_chairman', 'secretary', 'treasurer']);

const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });
const idOf = (ctx: EntityHookContext) => {
  const id = ctx.record['id'] ?? ctx.previous?.['id'];
  return typeof id === 'string' ? id : '';
};

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

/** Made on the sale screens (posting, numbering, units): never through the generic API. */
const readOnly = (
  what: string,
  code = 'use_sale_screen',
  where = 'the land unit sale screens',
): EntityHookSet => {
  const refuse = () => {
    throw rule(code, `${what} are made on ${where}`);
  };
  return { beforeCreate: refuse, beforeUpdate: refuse, beforeDelete: refuse };
};

interface SeatRow {
  seat: string | null;
  rosterId: string | null;
  toDate: string | null;
}

/** Every seat is held by an active member of the project's roster; one holder per office. */
async function checkSeats(repo: RepoContext, projectId: string, seats: SeatRow[]) {
  const ids = [...new Set(seats.map((s) => s.rosterId).filter((v): v is string => !!v))];
  const roster = ids.length
    ? await repo.tx
        .select({ id: ghRoster.id, projectId: ghRoster.projectId, status: ghRoster.status })
        .from(ghRoster)
        .where(and(inArray(ghRoster.id, ids), isNull(ghRoster.deletedAt)))
    : [];
  const byId = new Map(roster.map((r) => [r.id, r]));
  const held = new Map<string, number>();
  for (const [i, s] of seats.entries()) {
    const r = s.rosterId ? byId.get(s.rosterId) : undefined;
    // An ended seat (to date) stays as history even when its holder later defaulted.
    if (!r || r.projectId !== projectId || (r.status !== 'active' && !s.toDate))
      throw rule(
        'not_on_roster',
        'A seat must be held by an active member on this project’s roster',
        `seats.${i}.roster_id`,
      );
    if (s.seat && OFFICE_SEATS.has(s.seat) && !s.toDate) {
      if (held.has(s.seat))
        throw rule('seat_taken', 'Only one person holds this seat at a time', `seats.${i}.seat`);
      held.set(s.seat, i);
    }
  }
}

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
  entityHooks[HOOK_KEYS.unitSale] = readOnly('Land unit sales');
  entityHooks[HOOK_KEYS.unitSalePayment] = readOnly('Land unit receipts');
  // Made on the replacement and lottery screens (P5b-10, P5b-11).
  entityHooks[HOOK_KEYS.settlement] = readOnly(
    'Settlements',
    'use_replacement_screen',
    'the replacement screen',
  );
  entityHooks[HOOK_KEYS.allocation] = readOnly(
    'Allocations',
    'use_lottery_screen',
    'the lottery screen',
  );
  // Made on the joint account screen (P5b-08); the register and receipt are P5b-13.
  entityHooks[HOOK_KEYS.deposit] = readOnly(
    'Member deposits',
    'use_funding_screen',
    'the joint account screen',
  );
  entityHooks[HOOK_KEYS.requirement] = {
    async beforeCreate(ctx) {
      const projectId = str(ctx.record['project_id']) ?? '';
      await service.groupProject(ctx.repo, projectId);
      const taken = await count(
        ctx.repo,
        ctx.repo.tx
          .select({ n: sql<number>`count(*)::int` })
          .from(ghProjectRequirements)
          .where(
            and(
              eq(ghProjectRequirements.projectId, projectId),
              isNull(ghProjectRequirements.deletedAt),
            ),
          ),
      );
      if (taken)
        throw rule(
          'requirement_exists',
          'The project has its requirements already: open and edit them',
          'project_id',
        );
    },
    beforeUpdate(ctx) {
      if (ctx.changed.includes('project_id'))
        throw rule('project_fixed', 'The project of requirements can’t change', 'project_id');
    },
  };
  const committeeCheck = async (ctx: EntityHookContext) => {
    const projectId = str(ctx.record['project_id']) ?? '';
    await service.groupProject(ctx.repo, projectId);
    const given = ctx.children?.['seats'];
    // Without seats in the request only a project change re-checks the stored seats.
    if (!given && (!ctx.previous || !ctx.changed.includes('project_id'))) return;
    const seats: SeatRow[] = given
      ? given.map((r) => ({
          seat: str(r['seat']),
          rosterId: str(r['roster_id']),
          toDate: str(r['to_date']),
        }))
      : await ctx.repo.tx
          .select({
            seat: ghCommitteeSeats.seat,
            rosterId: ghCommitteeSeats.rosterId,
            toDate: ghCommitteeSeats.toDate,
          })
          .from(ghCommitteeSeats)
          .where(
            and(eq(ghCommitteeSeats.committeeId, idOf(ctx)), isNull(ghCommitteeSeats.deletedAt)),
          );
    await checkSeats(ctx.repo, projectId, seats);
  };
  entityHooks[HOOK_KEYS.committee] = {
    beforeCreate: committeeCheck,
    beforeUpdate: committeeCheck,
    beforeDelete(ctx) {
      if (ctx.previous?.['status'] !== 'proposed')
        throw rule('committee_registered', 'A registered committee is dissolved, not deleted');
    },
  };
  const workflowHooks: Record<string, (ctx: TransitionHookContext) => Promise<void>> = {
    [HOOK_KEYS.decisionRecord]: (ctx) => service.onDecisionRecorded(ctx),
    [HOOK_KEYS.decisionApprove]: (ctx) => service.onDecisionApproved(ctx),
    // proposed → registered: at least one open seat; the date it was registered.
    [HOOK_KEYS.committeeRegister]: async (ctx) => {
      const seats = await count(
        ctx.repo,
        ctx.repo.tx
          .select({ n: sql<number>`count(*)::int` })
          .from(ghCommitteeSeats)
          .where(
            and(
              eq(ghCommitteeSeats.committeeId, ctx.recordId),
              isNull(ghCommitteeSeats.toDate),
              isNull(ghCommitteeSeats.deletedAt),
            ),
          ),
      );
      if (!seats) throw rule('no_seats', 'Fill the committee’s seats before registering it');
      await ctx.repo.tx
        .update(ghCommittees)
        .set({ registeredOn: toBusinessDate(Date.now(), 'Asia/Dhaka') })
        .where(and(eq(ghCommittees.id, ctx.recordId), isNull(ghCommittees.registeredOn)));
    },
  };
  return { entityHooks, workflowHooks };
}
