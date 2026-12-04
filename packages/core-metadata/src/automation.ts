// Automations (docs/03 §9, P2-01): a trigger (record change, schedule, domain event), an
// optional condition and actions. Run async in the worker with retries; loop guard depth 3.
import { FilterSchema } from '@nexus/contracts';
import { z } from 'zod';

import { ActionSchema } from './action.js';
import { ExprSchema } from './expr.js';
import { I18nTextSchema } from './i18n-text.js';
import { EntityKeySchema, FieldKeySchema, ObjectKeySchema } from './keys.js';

const CRON_RANGES: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];
const CRON_ITEM = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/;

/** Five-field cron (minute hour day month weekday): `*`, numbers in range, lists, ranges, steps. */
export function isValidCron(expr: string): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  return parts.every((part, i) => {
    const [lo, hi] = CRON_RANGES[i]!;
    return part.split(',').every((item) => {
      const m = CRON_ITEM.exec(item);
      if (!m) return false;
      const [, , from, to, step] = m;
      const inRange = (n: string | undefined) =>
        n === undefined || (Number(n) >= lo && Number(n) <= hi);
      if (!inRange(from) || !inRange(to)) return false;
      if (from !== undefined && to !== undefined && Number(from) > Number(to)) return false;
      return step === undefined || Number(step) >= 1;
    });
  });
}

export const CronSchema = z
  .string()
  .max(100)
  .refine(isValidCron, 'Use a 5-field cron, e.g. "0 9 * * *"');

export const AutomationTriggerSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('record'),
    entity: EntityKeySchema,
    on: z.enum(['create', 'update', 'delete', 'transition']),
    transition: z
      .string()
      .regex(/^[a-z][a-z0-9_]*$/)
      .optional(),
    fieldsChanged: z.array(FieldKeySchema).max(20).optional(),
  }),
  z.strictObject({
    type: z.literal('schedule'),
    cron: CronSchema,
    entity: EntityKeySchema,
    filter: FilterSchema,
  }),
  z.strictObject({
    type: z.literal('event'),
    /** Domain event type, `<module>.<entity>.<what_happened>` (P1-07). */
    event: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$/),
  }),
]);

export const AutomationSchema = z
  .object({
    key: ObjectKeySchema,
    label: I18nTextSchema.optional(),
    enabled: z.boolean(),
    trigger: AutomationTriggerSchema,
    condition: ExprSchema.optional(),
    actions: z.array(ActionSchema).min(1).max(20),
  })
  .superRefine((a, ctx) => {
    const t = a.trigger;
    if (t.type === 'record') {
      if ((t.on === 'transition') !== (t.transition !== undefined)) {
        ctx.addIssue({
          code: 'custom',
          path: ['trigger', 'transition'],
          message:
            t.on === 'transition'
              ? 'Name the transition'
              : 'transition is only for on: "transition"',
        });
      }
      if (t.fieldsChanged && t.on !== 'update') {
        ctx.addIssue({
          code: 'custom',
          path: ['trigger', 'fieldsChanged'],
          message: 'fieldsChanged is only for on: "update"',
        });
      }
    }
    // set_field needs a record to set it on.
    a.actions.forEach((action, i) => {
      if (action.type === 'set_field' && t.type === 'event') {
        ctx.addIssue({
          code: 'custom',
          path: ['actions', i],
          message: 'set_field needs a record trigger',
        });
      }
    });
  });
export type Automation = z.infer<typeof AutomationSchema>;
export type AutomationInput = z.input<typeof AutomationSchema>;
