// A module's template + the client's wording → the message to send (P1-10).
import type { MessageTemplateChannel, MessageTemplateDeclaration } from '@nexus/core-metadata';
import type { Locale } from '@nexus/i18n';

import { renderTemplate, type TemplateVars, textToHtml } from './template.js';

export interface WordingOverride {
  channel: MessageTemplateChannel;
  locale: Locale;
  subject: string | null;
  body: string;
}

export interface Wording {
  subject: string | null;
  body: string;
  /** The client's wording (true) or the module default. */
  custom: boolean;
}

/** The wording in use for a channel and language (the client's, else the default). */
export function wordingFor(
  declaration: MessageTemplateDeclaration,
  channel: MessageTemplateChannel,
  locale: Locale,
  overrides: readonly WordingOverride[] = [],
): Wording | null {
  const own = overrides.find((o) => o.channel === channel && o.locale === locale);
  if (own) return { subject: own.subject, body: own.body, custom: true };
  const defaults = declaration.defaults[channel]?.[locale];
  return defaults
    ? { subject: defaults.subject ?? null, body: defaults.body, custom: false }
    : null;
}

export interface ComposedMessage {
  subject: string | null;
  text: string;
  /** E-mail only. */
  html: string | null;
}

/** Renders a template for sending; throws `MissingVariableError` for missing values. */
export function composeMessage(
  declaration: MessageTemplateDeclaration,
  channel: MessageTemplateChannel,
  locale: Locale,
  vars: TemplateVars,
  overrides: readonly WordingOverride[] = [],
): ComposedMessage {
  const wording = wordingFor(declaration, channel, locale, overrides);
  if (!wording) throw new Error(`Template ${declaration.key} has no ${channel} text`);
  const subject = wording.subject
    ? renderTemplate(wording.subject, vars, { locale, channel })
    : null;
  const text = renderTemplate(wording.body, vars, { locale, channel });
  return { subject, text, html: channel === 'email' ? textToHtml(text, locale) : null };
}

/** Example values of the declared variables (previews, test sends). */
export function exampleVars(declaration: MessageTemplateDeclaration): Record<string, string> {
  return Object.fromEntries(declaration.variables.map((v) => [v.name, v.example]));
}
