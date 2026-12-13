// E-mail over SMTP (P1-10): the client's own server or any provider's SMTP relay (Gmail, Microsoft
// 365, Zoho, SES, Brevo, SendGrid, Mailgun…). Password = secret `password`.
import nodemailer from 'nodemailer';
import { z } from 'zod';

import {
  type DeliveryResult,
  maskSecrets,
  type OutgoingMessage,
  type ProviderAdapter,
  snippet,
} from './adapter.js';

export const SmtpConfigSchema = z.object({
  host: z.string().trim().min(1).max(253),
  port: z.number().int().min(1).max(65_535),
  /** `tls` = implicit TLS (465); `starttls` = upgrade on 587/25; `none` = plain (local relays). */
  security: z.enum(['none', 'starttls', 'tls']),
  username: z.string().max(320).default(''),
  fromAddress: z.email().max(320),
  fromName: z.string().max(200).default(''),
  replyTo: z.union([z.email().max(320), z.literal('')]).default(''),
  /** Accept self-signed certificates (internal servers only). */
  allowInvalidCerts: z.boolean().default(false),
  timeoutMs: z.number().int().min(1000).max(60_000).default(20_000),
});
export type SmtpConfig = z.infer<typeof SmtpConfigSchema>;
export type SmtpConfigInput = z.input<typeof SmtpConfigSchema>;

export const SMTP_SECRET_NAMES = ['password'] as const;

export interface SmtpTransportLike {
  sendMail(mail: Record<string, unknown>): Promise<{ messageId?: string; response?: string }>;
}

export class SmtpAdapter implements ProviderAdapter {
  readonly channel = 'email' as const;
  private readonly config: SmtpConfig;
  private readonly transport: SmtpTransportLike;

  constructor(
    config: SmtpConfigInput,
    private readonly secrets: Readonly<Record<string, string>>,
    deps: { transport?: SmtpTransportLike; now?: () => number } = {},
  ) {
    this.config = SmtpConfigSchema.parse(config);
    this.now = deps.now ?? Date.now;
    const c = this.config;
    this.transport =
      deps.transport ??
      nodemailer.createTransport({
        host: c.host,
        port: c.port,
        secure: c.security === 'tls',
        requireTLS: c.security === 'starttls',
        ignoreTLS: c.security === 'none',
        ...(c.username ? { auth: { user: c.username, pass: secrets['password'] ?? '' } } : {}),
        tls: { rejectUnauthorized: !c.allowInvalidCerts },
        connectionTimeout: c.timeoutMs,
        greetingTimeout: c.timeoutMs,
        socketTimeout: c.timeoutMs,
      });
  }

  private readonly now: () => number;

  async send(message: OutgoingMessage): Promise<DeliveryResult> {
    const started = this.now();
    const c = this.config;
    try {
      const info = await this.transport.sendMail({
        from: c.fromName ? { name: c.fromName, address: c.fromAddress } : c.fromAddress,
        to: message.to,
        ...(c.replyTo ? { replyTo: c.replyTo } : {}),
        subject: message.subject ?? '',
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
        ...(message.attachments?.length
          ? {
              attachments: message.attachments.map((a) => ({
                filename: a.name,
                content: a.content,
                contentType: a.mime,
              })),
            }
          : {}),
        headers: { 'X-Nexus-Message-Id': message.messageId },
      });
      return {
        ok: true,
        providerRef: info.messageId ?? null,
        response: info.response ? snippet(maskSecrets(info.response, this.secrets)) : null,
        durationMs: this.now() - started,
      };
    } catch (err) {
      const e = err as { message?: string; code?: string; responseCode?: number };
      const reason = [e.code, e.responseCode, e.message].filter(Boolean).join(' ');
      return {
        ok: false,
        error: snippet(maskSecrets(reason || 'SMTP error', this.secrets), 300),
        durationMs: this.now() - started,
      };
    }
  }
}
