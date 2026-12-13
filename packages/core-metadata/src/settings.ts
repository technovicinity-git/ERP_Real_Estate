// Feature flags, typed module settings and translation overrides (docs/03 §2, P2-01).
import { z } from 'zod';

import { I18nTextSchema } from './i18n-text.js';
import { uniqueBy } from './keys.js';

/** A sub-feature switch; the license decides whether it may be on (04 §3.3). */
export const FeatureFlagSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/),
  label: I18nTextSchema,
  description: I18nTextSchema.optional(),
  default: z.boolean(),
});
export type FeatureFlag = z.infer<typeof FeatureFlagSchema>;

export const SETTING_TYPES = [
  'boolean',
  'int',
  'decimal',
  'money',
  'percent',
  'text',
  'select',
  'date',
  'json',
] as const;

/** A typed module setting (late fee policy, grace days…). Values are set per client. */
export const SettingDefinitionSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/),
    type: z.enum(SETTING_TYPES),
    label: I18nTextSchema,
    help: I18nTextSchema.optional(),
    default: z.unknown(),
    options: z.array(z.object({ value: z.string().min(1), label: I18nTextSchema })).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    /** Only the vendor (Studio) may change it; the client sees it read-only. */
    vendorLocked: z.boolean().default(false),
    /** Settings screen grouping. */
    group: z
      .string()
      .regex(/^[a-z][a-z0-9_]*$/)
      .optional(),
    /** Access: `setting.<module>` (09 §2.1). */
  })
  .superRefine((s, ctx) => {
    if (s.type === 'select') {
      if (!s.options?.length)
        ctx.addIssue({
          code: 'custom',
          path: ['options'],
          message: 'A select setting needs options',
        });
      else {
        uniqueBy(s.options, (o) => o.value, ctx, ['options'], 'option');
        if (!s.options.some((o) => o.value === s.default)) {
          ctx.addIssue({
            code: 'custom',
            path: ['default'],
            message: 'The default is not one of the options',
          });
        }
      }
    }
    const numeric = ['int', 'decimal', 'money', 'percent'].includes(s.type);
    if ((s.min !== undefined || s.max !== undefined) && !numeric) {
      ctx.addIssue({ code: 'custom', path: ['min'], message: 'min/max apply to numeric settings' });
    }
    // Money/decimal defaults are strings (exact), never floats (AGENTS §3 rule 5).
    if ((s.type === 'money' || s.type === 'decimal') && typeof s.default !== 'string') {
      ctx.addIssue({
        code: 'custom',
        path: ['default'],
        message: 'Money and decimal values are strings, e.g. "500.00"',
      });
    }
    if (s.type === 'boolean' && typeof s.default !== 'boolean') {
      ctx.addIssue({
        code: 'custom',
        path: ['default'],
        message: 'The default must be true or false',
      });
    }
    if (s.type === 'int' && !Number.isInteger(s.default)) {
      ctx.addIssue({
        code: 'custom',
        path: ['default'],
        message: 'The default must be a whole number',
      });
    }
  });
export type SettingDefinition = z.infer<typeof SettingDefinitionSchema>;

/** A label override: `{ locale: 'bn', key: 'real_estate.unit.field.facing', text: 'মুখ' }`. */
export const TranslationSchema = z.object({
  locale: z.enum(['en', 'bn']),
  /** What it relabels: `<entity>.field.<field>`, `menu.<key>`, `<object key>.label` … */
  key: z
    .string()
    .max(200)
    .regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/),
  text: z.string().trim().min(1).max(500),
});
export type Translation = z.infer<typeof TranslationSchema>;
