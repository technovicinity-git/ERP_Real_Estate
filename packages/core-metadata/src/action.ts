// Actions run by automations and after workflow transitions (docs/03 §8–9, P2-01). A webhook
// names a secret by reference (`secretRef`), never the secret itself.
import { z } from 'zod';

import { ExprSchema } from './expr.js';
import { I18nTextSchema } from './i18n-text.js';
import { CodeRefSchema, EntityKeySchema, FieldKeySchema, ObjectKeySchema } from './keys.js';

export const ActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('set_field'), field: FieldKeySchema, value: ExprSchema }),
  z.strictObject({
    type: z.literal('create_record'),
    entity: EntityKeySchema,
    values: z.record(FieldKeySchema, ExprSchema),
  }),
  /** Template = a message template key (P1-10, `MessageTemplateDeclaration`). */
  z.strictObject({ type: z.literal('send_email'), template: ObjectKeySchema, to: ExprSchema }),
  z.strictObject({ type: z.literal('send_sms'), template: ObjectKeySchema, to: ExprSchema }),
  z.strictObject({
    type: z.literal('notify'),
    /** Users to notify: an expression giving user ids (record owner, approvers…). */
    users: ExprSchema,
    /** An in-app message template, or an inline message. */
    template: ObjectKeySchema.optional(),
    message: I18nTextSchema.optional(),
  }),
  z.strictObject({
    type: z.literal('webhook'),
    url: z.url({ protocol: /^https$/ }).max(500),
    /** Name of a secret stored in the runtime (signing key), never the value. */
    secretRef: z.string().regex(/^[a-z][a-z0-9_.]{1,63}$/),
    payload: ExprSchema,
  }),
  z.strictObject({
    type: z.literal('run_hook'),
    hook: CodeRefSchema,
    params: z.record(z.string(), z.unknown()).optional(),
  }),
]);
export type Action = z.infer<typeof ActionSchema>;
