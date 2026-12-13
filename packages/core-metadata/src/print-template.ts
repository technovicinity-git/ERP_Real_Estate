// Print templates (docs/03 §11, P2-01): Handlebars HTML + CSS rendered to PDF by the worker. No
// scripts: `<script>`, inline event handlers and `javascript:` URLs are refused here, and the
// renderer's CSP blocks scripts too. Assets are file ids (logo, letterhead, signatures).
import { z } from 'zod';

import { I18nTextSchema } from './i18n-text.js';
import { EntityKeySchema, ObjectKeySchema } from './keys.js';

const NO_SCRIPT = /<\s*script|\son[a-z]+\s*=|javascript:/i;
const Html = (max: number) =>
  z
    .string()
    .max(max)
    .refine((html) => !NO_SCRIPT.test(html), 'Scripts are not allowed in templates');

const Millimetres = z.number().min(0).max(100);

export const PrintTemplateSchema = z.object({
  key: ObjectKeySchema,
  entity: EntityKeySchema,
  label: I18nTextSchema,
  paper: z.union([
    z.enum(['A4', 'A5', 'Letter', 'Legal']),
    z.object({ widthMm: z.number().min(50).max(1000), heightMm: z.number().min(50).max(1000) }),
  ]),
  orientation: z.enum(['portrait', 'landscape']).default('portrait'),
  marginsMm: z
    .object({ top: Millimetres, right: Millimetres, bottom: Millimetres, left: Millimetres })
    .default({ top: 15, right: 15, bottom: 15, left: 15 }),
  /** Handlebars body; helpers money, amountInWords, date, bnDigits, qr, barcode, t, ifEq, each. */
  html: Html(200_000),
  css: z.string().max(100_000).default(''),
  header: Html(20_000).optional(),
  footer: Html(20_000).optional(),
  pageNumbers: z.boolean().default(true),
  /** `record` = the record's language field or the user's; or always one language. */
  locale: z.enum(['user', 'en', 'bn']).default('user'),
  /** Named file ids usable as `{{asset "logo"}}`. */
  assets: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), z.uuid()).default({}),
  /** Access: `print.<key>` (09 §2.1). */
});
export type PrintTemplate = z.infer<typeof PrintTemplateSchema>;
export type PrintTemplateInput = z.input<typeof PrintTemplateSchema>;
