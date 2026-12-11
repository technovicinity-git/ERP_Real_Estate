// Inline translatable label carried by metadata (docs/03 §2): `{ en, bn }`.
// English is required; Bangla falls back to English until a translator fills it in
// (clients override labels with `putTranslation` overlay operations).
import { z } from 'zod';

export const I18nTextSchema = z.object({
  en: z.string().trim().min(1),
  bn: z.string().trim().min(1).optional(),
});
export type I18nText = z.infer<typeof I18nTextSchema>;

export type MetadataLocale = 'en' | 'bn';

export function resolveText(text: I18nText, locale: MetadataLocale): string {
  return (locale === 'bn' ? text.bn : undefined) ?? text.en;
}
