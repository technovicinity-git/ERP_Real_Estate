// Domain events of the group-housing module (02 §3, outbox; P5b-13). The default automations
// (§16, `metadata-notices.ts`) react to them. Each event carries what its message needs — names,
// amounts and the users to tell — because the facts are known when it happens; an automation sees
// the payload's plain values as message variables (`{{taskName}}`) and as `event.*`.
import { defineEvent } from '@nexus/core-events';
import { z } from 'zod';

const userIds = z.array(z.uuid()).max(50);
const money = z.string();
/** The message language; absent = the client's default. */
const locale = z.enum(['en', 'bn']).optional();

/** A roster member reached the project's defaulter rule (the daily flag or the board). */
export const defaulterFlagged = defineEvent(
  'group_housing.defaulter.flagged',
  z.object({
    rosterId: z.uuid(),
    projectId: z.uuid(),
    projectName: z.string(),
    memberNo: z.string(),
    memberName: z.string(),
    overdueAmount: money,
    overdueMonths: z.number().int(),
    /** Who decides on replacements (`gh.replacement.approve`) — the committee's office side. */
    notifyUserIds: userIds,
    companyId: z.uuid(),
  }),
);

/** A task passed the funding check and was funded. */
export const taskFunded = defineEvent(
  'group_housing.task.funded',
  z.object({
    taskId: z.uuid(),
    projectId: z.uuid(),
    projectName: z.string(),
    taskName: z.string(),
    amount: money,
    available: money,
    /** The project manager, else those who fund tasks (`gh.task.fund`). */
    notifyUserIds: userIds,
    companyId: z.uuid(),
  }),
);

/** A planned task due to start within a week can't be funded from the joint account. */
export const taskBlocked = defineEvent(
  'group_housing.task.blocked',
  z.object({
    taskId: z.uuid(),
    projectId: z.uuid(),
    projectName: z.string(),
    taskName: z.string(),
    plannedStart: z.string(),
    amount: money,
    available: money,
    shortfall: money,
    notifyUserIds: userIds,
    companyId: z.uuid(),
  }),
);

/** A reconciliation run found a difference (the project's previous run had none). */
export const reconciliationDifference = defineEvent(
  'group_housing.reconciliation.difference',
  z.object({
    runId: z.uuid(),
    projectId: z.uuid(),
    projectName: z.string(),
    cashDifference: money,
    depositsDifference: money,
    items: z.number().int(),
    /** Those who reconcile joint accounts (`gh.reconcile.run`). */
    notifyUserIds: userIds,
    companyId: z.uuid(),
  }),
);

/** A lottery result was published (the reveal): one event per allotted apartment. */
export const lotteryPublished = defineEvent(
  'group_housing.lottery.published',
  z.object({
    allocationId: z.uuid(),
    drawNo: z.string(),
    projectName: z.string(),
    memberName: z.string(),
    memberPhone: z.string().nullable(),
    unitCode: z.string(),
    aptType: z.string(),
    floor: z.string().nullable(),
    locale,
    companyId: z.uuid(),
  }),
);

/** An allotted apartment can be handed over: the draw is revealed and the member owes nothing due. */
export const handoverReady = defineEvent(
  'group_housing.handover.ready',
  z.object({
    allocationId: z.uuid(),
    projectName: z.string(),
    memberName: z.string(),
    memberPhone: z.string().nullable(),
    unitCode: z.string(),
    locale,
    companyId: z.uuid(),
  }),
);

/** Events the default automations of this module react to (the worker subscribes them). */
export const AUTOMATION_EVENTS = [
  defaulterFlagged,
  taskFunded,
  taskBlocked,
  reconciliationDifference,
  lotteryPublished,
  handoverReady,
] as const;

/** Aggregates of the events (metadata entities the automation engine knows). */
export const EVENT_AGGREGATE = {
  roster: 'group_housing.roster',
  project: 'real_estate.project',
  allocation: 'group_housing.allocation',
} as const;
