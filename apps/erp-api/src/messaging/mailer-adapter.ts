// The server's own SMTP (env `SMTP_*`, Mailpit in development) as a provider adapter: used for
// e-mail only while the client has no e-mail provider of their own (P1-10).
import type { DeliveryResult, OutgoingMessage, ProviderAdapter } from '@nexus/core-messaging';

import type { Mailer } from '../mail/mailer.js';

export class MailerAdapter implements ProviderAdapter {
  readonly channel = 'email' as const;

  constructor(
    private readonly mailer: Mailer,
    private readonly now: () => number = Date.now,
  ) {}

  async send(message: OutgoingMessage): Promise<DeliveryResult> {
    const started = this.now();
    try {
      await this.mailer.send({
        to: message.to,
        subject: message.subject ?? '',
        text: message.text,
        html: message.html ?? '',
      });
      return { ok: true, providerRef: null, durationMs: this.now() - started };
    } catch (err) {
      return {
        ok: false,
        error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
        durationMs: this.now() - started,
      };
    }
  }
}
