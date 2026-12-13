// Providers as stored (`integration_providers`) → adapters, and delivery with failover (P1-10).
import type { z } from 'zod';

import type { DeliveryResult, OutgoingMessage, ProviderAdapter } from './adapter.js';
import {
  HttpSmsAdapter,
  HttpSmsConfigSchema,
  type HttpSmsDeps,
  smsSecretNames,
} from './sms-http.js';
import {
  SMTP_SECRET_NAMES,
  SmtpAdapter,
  SmtpConfigSchema,
  type SmtpTransportLike,
} from './smtp.js';

export type ProviderChannel = 'email' | 'sms';
export type ProviderKindName = 'smtp' | 'http';

export const KIND_OF_CHANNEL: Record<ProviderChannel, ProviderKindName> = {
  email: 'smtp',
  sms: 'http',
};

/** Validates a provider's (non-secret) settings for its kind; throws a ZodError. */
export function parseProviderConfig(kind: ProviderKindName, config: unknown) {
  return kind === 'smtp' ? SmtpConfigSchema.parse(config) : HttpSmsConfigSchema.parse(config);
}

export function safeParseProviderConfig(kind: ProviderKindName, config: unknown) {
  return (kind === 'smtp' ? SmtpConfigSchema : HttpSmsConfigSchema).safeParse(
    config,
  ) as z.ZodSafeParseResult<Record<string, unknown>>;
}

/** The secret fields a provider's settings need (password, token, apiKey, …). */
export function providerSecretNames(kind: ProviderKindName, config: unknown): string[] {
  if (kind === 'smtp') return [...SMTP_SECRET_NAMES];
  const parsed = HttpSmsConfigSchema.safeParse(config);
  return parsed.success ? smsSecretNames(parsed.data) : [];
}

export interface StoredProvider {
  id: string;
  kind: ProviderKindName;
  config: unknown;
  secrets: Readonly<Record<string, string>>;
}

export interface AdapterDeps {
  fetch?: HttpSmsDeps['fetch'];
  /** Test seam: the SMTP transport for a provider. */
  smtpTransport?: (providerId: string) => SmtpTransportLike | undefined;
}

export function createAdapter(provider: StoredProvider, deps: AdapterDeps = {}): ProviderAdapter {
  if (provider.kind === 'smtp') {
    const transport = deps.smtpTransport?.(provider.id);
    return new SmtpAdapter(
      SmtpConfigSchema.parse(provider.config),
      provider.secrets,
      transport ? { transport } : {},
    );
  }
  return new HttpSmsAdapter(
    HttpSmsConfigSchema.parse(provider.config),
    provider.secrets,
    deps.fetch ? { fetch: deps.fetch } : {},
  );
}

export interface ProviderAttempt extends DeliveryResult {
  providerId: string;
}

export interface FailoverResult {
  ok: boolean;
  /** The provider that delivered it (or the last one tried). */
  providerId: string | null;
  providerRef: string | null;
  attempts: ProviderAttempt[];
  error: string | null;
}

/** Tries each provider in order until one delivers. */
export async function deliverWithFailover(
  providers: readonly { id: string; adapter: ProviderAdapter }[],
  message: OutgoingMessage,
): Promise<FailoverResult> {
  const attempts: ProviderAttempt[] = [];
  for (const { id, adapter } of providers) {
    let result: DeliveryResult;
    try {
      result = await adapter.send(message);
    } catch (err) {
      result = {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        durationMs: 0,
      };
    }
    attempts.push({ ...result, providerId: id });
    if (result.ok) {
      return {
        ok: true,
        providerId: id,
        providerRef: result.providerRef ?? null,
        attempts,
        error: null,
      };
    }
  }
  const last = attempts.at(-1);
  return {
    ok: false,
    providerId: last?.providerId ?? null,
    providerRef: null,
    attempts,
    error: last
      ? attempts
          .map((a) => a.error)
          .filter(Boolean)
          .join(' · ')
      : 'no_provider',
  };
}
