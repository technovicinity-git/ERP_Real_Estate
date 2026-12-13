// Generic HTTP SMS gateway adapter (P1-10). One configurable adapter covers almost every gateway
// (Bangladeshi and international): GET or POST; query, form, JSON fields or a raw body template;
// any headers; five ways to authenticate; the number in the shape the gateway wants; extra fields
// for Unicode (Bangla) text; and a success rule (status codes, text in the answer, a JSON value)
// plus where the gateway's message id is. Values use placeholders:
//   {{to}} {{message}} {{sender}} {{messageId}} {{secret.<name>}}
import { z } from 'zod';

import {
  type DeliveryResult,
  maskSecrets,
  type OutgoingMessage,
  type ProviderAdapter,
  snippet,
} from './adapter.js';
import { formatPhone, normalisePhone, PHONE_FORMATS, smsSize } from './phone.js';

const SecretName = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/);
const Pair = z.object({ key: z.string().trim().min(1).max(100), value: z.string().max(2000) });

export const SmsAuthSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  /** Basic: username here, password = secret `password`. */
  z.object({ type: z.literal('basic'), username: z.string().min(1).max(200) }),
  /** `Authorization: Bearer <secret token>`. */
  z.object({ type: z.literal('bearer') }),
  /** A header carrying secret `apiKey`, optionally with a prefix (`App `, `Token `…). */
  z.object({
    type: z.literal('header'),
    name: z.string().min(1).max(100),
    prefix: z.string().max(40).default(''),
  }),
  /** A query parameter carrying secret `apiKey`. */
  z.object({ type: z.literal('query'), name: z.string().min(1).max(100) }),
]);
export type SmsAuth = z.infer<typeof SmsAuthSchema>;

export const HttpSmsConfigSchema = z.object({
  method: z.enum(['GET', 'POST']),
  url: z.url({ protocol: /^https?$/ }).max(500),
  bodyType: z.enum(['none', 'form', 'json', 'raw']).default('none'),
  query: z.array(Pair).max(30).default([]),
  /** Fields for a `form` or `json` body. */
  body: z.array(Pair).max(30).default([]),
  /** Body template for `raw` (nested JSON, XML…); values are JSON-escaped when the type is JSON. */
  rawBody: z.string().max(5000).default(''),
  rawContentType: z.string().max(100).default('application/json'),
  headers: z.array(Pair).max(30).default([]),
  auth: SmsAuthSchema.default({ type: 'none' }),
  /** Names of the secret values this setup uses (shown as password fields). */
  secretNames: z.array(SecretName).max(10).default([]),
  phoneFormat: z.enum(PHONE_FORMATS).default('intl'),
  countryCode: z
    .string()
    .regex(/^\d{1,4}$/)
    .default('880'),
  sender: z.string().max(40).default(''),
  unicode: z
    .object({
      /** When to add `params`: never, only for non-GSM text (Bangla…), or always. */
      mode: z.enum(['never', 'auto', 'always']).default('never'),
      params: z.array(Pair).max(10).default([]),
    })
    .default({ mode: 'never', params: [] }),
  success: z
    .object({
      /** Accepted HTTP statuses; empty = any 2xx. */
      statuses: z.array(z.number().int().min(100).max(599)).max(20).default([]),
      bodyContains: z.string().max(200).default(''),
      /** Dotted path into a JSON answer (`status`, `data.code`, `messages[0].status.groupId`). */
      jsonPath: z.string().max(200).default(''),
      jsonEquals: z.string().max(200).default(''),
    })
    .default({ statuses: [], bodyContains: '', jsonPath: '', jsonEquals: '' }),
  messageIdPath: z.string().max(200).default(''),
  messageIdRegex: z.string().max(200).default(''),
  timeoutMs: z.number().int().min(1000).max(60_000).default(15_000),
  maxParts: z.number().int().min(1).max(10).default(5),
});
export type HttpSmsConfig = z.infer<typeof HttpSmsConfigSchema>;
export type HttpSmsConfigInput = z.input<typeof HttpSmsConfigSchema>;

/** Secret names the auth type needs on top of `secretNames`. */
export function authSecretNames(auth: SmsAuth): string[] {
  switch (auth.type) {
    case 'basic':
      return ['password'];
    case 'bearer':
      return ['token'];
    case 'header':
    case 'query':
      return ['apiKey'];
    default:
      return [];
  }
}

export function smsSecretNames(config: HttpSmsConfig): string[] {
  return [...new Set([...authSecretNames(config.auth), ...config.secretNames])];
}

/** `a.b[0].c` in a parsed JSON value. */
export function jsonAt(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const part of path.match(/[^.[\]]+/g) ?? []) {
    // Own properties only: a gateway answer can't reach `__proto__` or `constructor` (P9-08).
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, part))
      return undefined;
    // nosemgrep: javascript.lang.security.audit.prototype-pollution.prototype-pollution-loop.prototype-pollution-loop -- read-only walk, own properties only (Object.hasOwn above)
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/** A JSON scalar as text; objects/arrays/missing → ''. */
function scalarText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : '';
}

export interface BuiltRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body: string | null;
}

const PLACEHOLDER = /\{\{\s*(to|message|sender|messageId|secret\.[a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;

export class SmsConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SmsConfigError';
  }
}

/** The HTTP request for a message — pure (tests, presets, "what will be sent"). */
export function buildSmsRequest(
  config: HttpSmsConfig,
  secrets: Readonly<Record<string, string>>,
  message: Pick<OutgoingMessage, 'to' | 'text' | 'messageId'>,
): BuiltRequest {
  const to = formatPhone(
    normalisePhone(message.to, config.countryCode),
    config.phoneFormat,
    config.countryCode,
  );
  const values: Record<string, string> = {
    to,
    message: message.text,
    sender: config.sender,
    messageId: message.messageId,
  };
  const fill = (template: string, escape: (s: string) => string = (s) => s) =>
    template.replace(PLACEHOLDER, (_, name: string) => {
      if (name.startsWith('secret.')) {
        const secret = secrets[name.slice(7)];
        if (secret === undefined) throw new SmsConfigError(`Secret "${name.slice(7)}" is not set`);
        return escape(secret);
      }
      return escape(values[name] ?? '');
    });

  const size = smsSize(message.text);
  const unicode =
    config.unicode.mode === 'always' ||
    (config.unicode.mode === 'auto' && size.encoding === 'unicode');
  const extra = unicode ? config.unicode.params : [];

  const url = new URL(fill(config.url));
  const bodyFields =
    config.method === 'POST' && (config.bodyType === 'form' || config.bodyType === 'json');
  for (const p of [...config.query, ...(bodyFields ? [] : extra)]) {
    url.searchParams.set(p.key, fill(p.value));
  }
  if (config.auth.type === 'query') url.searchParams.set(config.auth.name, secrets['apiKey'] ?? '');

  // No prototype: an admin-typed header name like `__proto__` stays a plain key (P9-08).
  const headers = Object.create(null) as Record<string, string>;
  // nosemgrep: javascript.express.security.audit.remote-property-injection.remote-property-injection -- headers is a null-prototype object; keys are admin-set header names
  for (const h of config.headers) headers[h.key] = fill(h.value);
  switch (config.auth.type) {
    case 'basic':
      headers['Authorization'] =
        `Basic ${Buffer.from(`${config.auth.username}:${secrets['password'] ?? ''}`).toString('base64')}`;
      break;
    case 'bearer':
      headers['Authorization'] = `Bearer ${secrets['token'] ?? ''}`;
      break;
    case 'header':
      // nosemgrep: javascript.express.security.audit.remote-property-injection.remote-property-injection -- headers is a null-prototype object; keys are admin-set header names
      headers[config.auth.name] = `${config.auth.prefix}${secrets['apiKey'] ?? ''}`;
      break;
    default:
      break;
  }

  let body: string | null = null;
  if (config.method === 'POST') {
    const fields = [...config.body, ...extra];
    if (config.bodyType === 'form') {
      body = new URLSearchParams(
        fields.map((f): [string, string] => [f.key, fill(f.value)]),
      ).toString();
      headers['Content-Type'] ??= 'application/x-www-form-urlencoded';
    } else if (config.bodyType === 'json') {
      body = JSON.stringify(Object.fromEntries(fields.map((f) => [f.key, fill(f.value)])));
      headers['Content-Type'] ??= 'application/json';
    } else if (config.bodyType === 'raw') {
      const json = /json/i.test(config.rawContentType);
      body = fill(config.rawBody, json ? (s) => JSON.stringify(s).slice(1, -1) : undefined);
      headers['Content-Type'] ??= config.rawContentType;
    }
  }
  return { url: url.toString(), method: config.method, headers, body };
}

export interface HttpSmsDeps {
  fetch?: typeof fetch;
  now?: () => number;
}

export class HttpSmsAdapter implements ProviderAdapter {
  readonly channel = 'sms' as const;
  private readonly config: HttpSmsConfig;

  constructor(
    config: HttpSmsConfigInput,
    private readonly secrets: Readonly<Record<string, string>>,
    private readonly deps: HttpSmsDeps = {},
  ) {
    this.config = HttpSmsConfigSchema.parse(config);
  }

  async send(message: OutgoingMessage): Promise<DeliveryResult> {
    const now = this.deps.now ?? Date.now;
    const started = now();
    const done = (r: Omit<DeliveryResult, 'durationMs'>): DeliveryResult => ({
      ...r,
      ...(r.error ? { error: maskSecrets(r.error, this.secrets) } : {}),
      ...(r.response ? { response: snippet(maskSecrets(r.response, this.secrets)) } : {}),
      durationMs: now() - started,
    });
    const size = smsSize(message.text);
    if (size.parts > this.config.maxParts) {
      return done({
        ok: false,
        error: `too_long: ${size.parts} parts (max ${this.config.maxParts})`,
      });
    }
    let request: BuiltRequest;
    try {
      request = buildSmsRequest(this.config, this.secrets, message);
    } catch (err) {
      return done({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    let status: number;
    let text: string;
    try {
      const res = await (this.deps.fetch ?? fetch)(request.url, {
        method: request.method,
        headers: request.headers,
        ...(request.body !== null ? { body: request.body } : {}),
        signal: AbortSignal.timeout(this.config.timeoutMs),
        redirect: 'follow',
      });
      status = res.status;
      text = await res.text();
    } catch (err) {
      const reason =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
          ? `timeout after ${this.config.timeoutMs} ms`
          : `network: ${err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message) : String(err)}`;
      return done({ ok: false, error: reason, status: null });
    }

    const s = this.config.success;
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    const statusOk = s.statuses.length
      ? s.statuses.includes(status)
      : status >= 200 && status < 300;
    const containsOk = !s.bodyContains || text.includes(s.bodyContains);
    const jsonOk = !s.jsonPath || scalarText(jsonAt(json, s.jsonPath)) === s.jsonEquals;
    const ok = statusOk && containsOk && jsonOk;

    let providerRef: string | null = null;
    if (this.config.messageIdPath) {
      const id = jsonAt(json, this.config.messageIdPath);
      providerRef = scalarText(id) || null;
    }
    if (!providerRef && this.config.messageIdRegex) {
      try {
        const m = new RegExp(this.config.messageIdRegex).exec(text);
        providerRef = m?.[1] ?? m?.[0] ?? null;
      } catch {
        providerRef = null;
      }
    }
    const why = !statusOk
      ? `HTTP ${status}`
      : !containsOk
        ? 'answer did not contain the success text'
        : 'answer did not match the success value';
    return done({
      ok,
      providerRef,
      status,
      response: text,
      ...(ok ? {} : { error: why }),
    });
  }
}
