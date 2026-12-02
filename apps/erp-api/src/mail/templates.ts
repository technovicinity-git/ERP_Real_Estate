// E-mail templates. Texts come from the @nexus/i18n dictionaries (rule 7: no literals),
// in the recipient's language. HTML is minimal and inline-styled (mail clients ignore
// <style>); every value is escaped.
import { formatNumber, getTranslator, type Locale } from '@nexus/i18n';

import type { MailMessage } from './mailer.js';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

export interface PasswordResetMail {
  to: string;
  locale: Locale;
  fullName: string;
  /** Latin digits in every language: it is typed back into the form. */
  code: string;
  minutes: number;
}

export async function passwordResetMail(input: PasswordResetMail): Promise<MailMessage> {
  const t = await getTranslator(input.locale);
  const app = t('app.name');
  const greeting = t('email.passwordReset.greeting', { name: input.fullName });
  const intro = t('email.passwordReset.intro', { app });
  const expires = t('email.passwordReset.expires', {
    minutes: formatNumber(input.minutes, { locale: input.locale }),
  });
  const ignore = t('email.passwordReset.ignore');
  const never = t('email.passwordReset.never');
  const text = [
    greeting,
    '',
    intro,
    '',
    `    ${input.code}`,
    '',
    expires,
    ignore,
    never,
    '',
    `— ${app}`,
  ].join('\n');
  const p = (s: string) => `<p style="margin:0 0 12px">${escapeHtml(s)}</p>`;
  const html = `<!doctype html>
<html lang="${input.locale}"><body style="margin:0;padding:24px;background:#f4f4f5;font-family:Arial,'Noto Sans Bengali',sans-serif;color:#18181b">
<div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:8px;padding:24px">
${p(greeting)}
${p(intro)}
<p style="margin:16px 0;font-size:28px;font-weight:bold;letter-spacing:6px;font-family:Consolas,monospace">${escapeHtml(input.code)}</p>
${p(expires)}
${p(ignore)}
${p(never)}
<p style="margin:16px 0 0;color:#52525b">— ${escapeHtml(app)}</p>
</div></body></html>`;
  return {
    to: input.to,
    subject: t('email.passwordReset.subject', { app }),
    text,
    html,
  };
}
