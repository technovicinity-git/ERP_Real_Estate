// What every provider adapter does (P1-10): send one message, say whether it went and what the
// provider answered. Adapters never throw for a provider refusal — they return `ok: false` with
// a short reason, so failover can try the next one; secrets never appear in a result.

export interface OutgoingMessage {
  channel: 'email' | 'sms';
  to: string;
  subject?: string | null;
  text: string;
  html?: string | null;
  /** E-mail attachments (scheduled reports). SMS ignores them. */
  attachments?: { name: string; mime: string; content: Buffer }[];
  /** Our message id (the log row) — some gateways take it as a client reference. */
  messageId: string;
}

export interface DeliveryResult {
  ok: boolean;
  /** The provider's id for the message, when it gives one. */
  providerRef?: string | null;
  /** Short, secret-free reason when `ok` is false. */
  error?: string | null;
  /** HTTP status (SMS gateways). */
  status?: number | null;
  /** First 500 characters of the provider's answer, secrets masked (tests, the log). */
  response?: string | null;
  durationMs: number;
}

export interface ProviderAdapter {
  readonly channel: 'email' | 'sms';
  send(message: OutgoingMessage): Promise<DeliveryResult>;
}

/** Replaces every secret value in a text with •••• (answers, URLs, errors). */
export function maskSecrets(text: string, secrets: Readonly<Record<string, string>>): string {
  let out = text;
  for (const value of Object.values(secrets)) {
    if (value && value.length >= 4) out = out.split(value).join('••••');
  }
  return out;
}

export const snippet = (text: string, max = 500) =>
  text.length > max ? `${text.slice(0, max)}…` : text;
