// Domain event of every generic write (P2-07): automations (P2-13) and other modules react to
// it through the outbox. `depth` counts automation-caused writes (loop guard, 03 §9).
import { defineEvent } from '@nexus/core-events';
import { z } from 'zod';

export const RECORD_ACTIONS = ['create', 'update', 'delete', 'restore', 'transition'] as const;

export const recordChanged = defineEvent(
  'core.record.changed',
  z.object({
    entity: z.string(),
    id: z.uuid(),
    action: z.enum(RECORD_ACTIONS),
    /** Field keys that changed (update), all set fields (create). */
    changed: z.array(z.string()),
    /** Workflow transition key (action `transition`). */
    transition: z.string().optional(),
    /** 0 for a user's change; automations add 1 (max 3). */
    depth: z.number().int().min(0).default(0),
    userId: z.uuid().nullable(),
    companyId: z.uuid().nullable(),
  }),
);

export type RecordChanged = z.output<typeof recordChanged.schema>;

/**
 * A transition was submitted for approval (P5-17): a request now waits in the approvers' inbox.
 * Automations react with `{"type": "event", "event": "core.workflow.submitted"}` and a condition
 * on `event.workflow` / `event.transition` (e.g. tell the approvers of bookings). Aggregate = the
 * record, so module automation context (approvers, customer…) is available.
 */
export const workflowSubmitted = defineEvent(
  'core.workflow.submitted',
  z.object({
    requestId: z.uuid(),
    entity: z.string(),
    recordId: z.uuid(),
    workflow: z.string(),
    transition: z.string(),
    amount: z.string().nullable(),
    requestedBy: z.uuid().nullable(),
    companyId: z.uuid().nullable(),
  }),
);
