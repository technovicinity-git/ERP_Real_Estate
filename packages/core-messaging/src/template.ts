// Message templates with variables (08 core-admin, P1-10) — pure.
//
// `{{name}}` inserts a variable; `{{amount|money}}`, `{{dueDate|date}}` and `{{count|number}}`
// format it for the message's language (Bangla digits in `bn`). Values are HTML-escaped in the
// e-mail's HTML part only. A template may use only the variables its declaration lists (checked
// when the client saves a wording); sending with a variable missing is refused, so a customer
// never gets "Dear {{customerName}}".
import { formatDate, formatMoney, formatNumber, type Locale } from '@nexus/i18n';

export const TEMPLATE_FORMATS = ['money', 'date', 'number'] as const;
export type TemplateFormat = (typeof TEMPLATE_FORMATS)[number];

const PLACEHOLDER = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*(?:\|\s*([a-z]+)\s*)?\}\}/g;
/** Any `{{…}}` at all (to find malformed ones the strict pattern skips). */
const ANY_PLACEHOLDER = /\{\{([^}]*)\}\}/g;

export type TemplateVars = Readonly<Record<string, string | number | null | undefined>>;

export interface TemplateProblem {
  code: 'unknown_variable' | 'unknown_format' | 'malformed_placeholder' | 'empty' | 'too_long';
  value?: string;
}

/** Variables a text uses, in order of first use. */
export function templateVariables(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) if (!out.includes(m[1]!)) out.push(m[1]!);
  return out;
}

/** Problems with a template text against the declared variables; empty = valid. */
export function validateTemplate(
  text: string,
  declared: readonly string[],
  options: { maxLength?: number; required?: boolean } = {},
): TemplateProblem[] {
  const problems: TemplateProblem[] = [];
  if ((options.required ?? true) && !text.trim()) return [{ code: 'empty' }];
  if (options.maxLength && text.length > options.maxLength) problems.push({ code: 'too_long' });
  for (const m of text.matchAll(ANY_PLACEHOLDER)) {
    const strict = new RegExp(PLACEHOLDER.source).exec(m[0]);
    if (!strict || strict[0] !== m[0]) {
      problems.push({ code: 'malformed_placeholder', value: m[0] });
      continue;
    }
    const [, name, format] = strict;
    if (!declared.includes(name!)) problems.push({ code: 'unknown_variable', value: name! });
    if (format && !(TEMPLATE_FORMATS as readonly string[]).includes(format)) {
      problems.push({ code: 'unknown_format', value: format });
    }
  }
  return problems;
}

export class MissingVariableError extends Error {
  constructor(readonly variables: string[]) {
    super(`Missing template variables: ${variables.join(', ')}`);
    this.name = 'MissingVariableError';
  }
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

export interface RenderOptions {
  locale: Locale;
  /** `sms`: money as `Tk 1,250.00` in English (keeps the SMS in the cheaper GSM alphabet). */
  channel?: 'email' | 'sms' | 'in_app';
  /** Escape values for HTML. */
  html?: boolean;
}

function formatValue(value: string | number, format: string | undefined, options: RenderOptions) {
  const { locale } = options;
  switch (format) {
    case 'money': {
      const amount = String(value);
      if (options.channel === 'sms' && locale === 'en') {
        return `Tk ${formatMoney(amount, { locale, symbol: false })}`;
      }
      return formatMoney(amount, { locale });
    }
    case 'date':
      return formatDate(String(value), { locale });
    case 'number':
      return formatNumber(value, { locale });
    default:
      return String(value);
  }
}

/** Renders a template. Throws `MissingVariableError` listing every variable without a value. */
export function renderTemplate(text: string, vars: TemplateVars, options: RenderOptions): string {
  const missing = templateVariables(text).filter((name) => {
    const v = vars[name];
    return v === undefined || v === null || v === '';
  });
  if (missing.length) throw new MissingVariableError(missing);
  return text.replace(PLACEHOLDER, (_, name: string, format: string | undefined) => {
    const out = formatValue(vars[name]!, format, options);
    return options.html ? escapeHtml(out) : out;
  });
}

/** A plain-text body as simple, inline-styled HTML (mail clients ignore <style>). */
export function textToHtml(text: string, locale: Locale): string {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 12px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
  return `<!doctype html>
<html lang="${locale}"><body style="margin:0;padding:24px;background:#f4f4f5;font-family:Arial,'Noto Sans Bengali',sans-serif;color:#18181b">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:24px">
${paragraphs}
</div></body></html>`;
}
