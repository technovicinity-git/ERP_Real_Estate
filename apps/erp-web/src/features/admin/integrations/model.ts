// Pure helpers of the Integrations screen (P1-10): provider settings ↔ form values, the secret
// fields a setup needs, and where a server error belongs on the form. Kept out of the
// components so they are unit-tested.
import type { MessageStatusValue } from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';

export interface Pair {
  key: string;
  value: string;
}

// ------------------------------------------------------------------ e-mail (SMTP)

export interface EmailForm {
  name: string;
  enabled: boolean;
  host: string;
  port: string;
  security: 'none' | 'starttls' | 'tls';
  username: string;
  fromAddress: string;
  fromName: string;
  replyTo: string;
  allowInvalidCerts: boolean;
  timeoutMs: string;
  secrets: Record<string, string>;
}

const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
const num = (v: unknown, fallback: number) => String(typeof v === 'number' ? v : fallback);
const pairs = (v: unknown): Pair[] =>
  Array.isArray(v)
    ? v.map((p: { key?: unknown; value?: unknown }) => ({ key: str(p.key), value: str(p.value) }))
    : [];

export function emailFormFrom(
  name: string,
  enabled: boolean,
  c: Record<string, unknown>,
): EmailForm {
  const security = c['security'];
  return {
    name,
    enabled,
    host: str(c['host']),
    port: num(c['port'], 587),
    security: security === 'none' || security === 'tls' ? security : 'starttls',
    username: str(c['username']),
    fromAddress: str(c['fromAddress']),
    fromName: str(c['fromName']),
    replyTo: str(c['replyTo']),
    allowInvalidCerts: c['allowInvalidCerts'] === true,
    timeoutMs: num(c['timeoutMs'], 20_000),
    secrets: {},
  };
}

export function emailConfig(f: EmailForm): Record<string, unknown> {
  return {
    host: f.host.trim(),
    port: Number(f.port),
    security: f.security,
    username: f.username.trim(),
    fromAddress: f.fromAddress.trim(),
    fromName: f.fromName.trim(),
    replyTo: f.replyTo.trim(),
    allowInvalidCerts: f.allowInvalidCerts,
    timeoutMs: Number(f.timeoutMs),
  };
}

// ------------------------------------------------------------------ SMS (HTTP gateway)

export const AUTH_TYPES = ['none', 'basic', 'bearer', 'header', 'query'] as const;
export type AuthType = (typeof AUTH_TYPES)[number];

export interface SmsForm {
  name: string;
  enabled: boolean;
  method: 'GET' | 'POST';
  url: string;
  bodyType: 'none' | 'form' | 'json' | 'raw';
  query: Pair[];
  body: Pair[];
  rawBody: string;
  rawContentType: string;
  headers: Pair[];
  authType: AuthType;
  authUsername: string;
  authName: string;
  authPrefix: string;
  /** Comma-separated names of the secret values the setup uses. */
  secretNames: string;
  phoneFormat: 'e164' | 'intl' | 'local';
  countryCode: string;
  sender: string;
  unicodeMode: 'never' | 'auto' | 'always';
  unicodeParams: Pair[];
  /** Comma-separated HTTP statuses; empty = any 2xx. */
  successStatuses: string;
  bodyContains: string;
  jsonPath: string;
  jsonEquals: string;
  messageIdPath: string;
  messageIdRegex: string;
  timeoutMs: string;
  maxParts: string;
  secrets: Record<string, string>;
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};

export function smsFormFrom(name: string, enabled: boolean, c: Record<string, unknown>): SmsForm {
  const auth = obj(c['auth']);
  const unicode = obj(c['unicode']);
  const success = obj(c['success']);
  const type = str(auth['type'], 'none');
  const bodyType = str(c['bodyType'], 'none');
  const phone = str(c['phoneFormat'], 'intl');
  const mode = str(unicode['mode'], 'never');
  return {
    name,
    enabled,
    method: c['method'] === 'GET' ? 'GET' : 'POST',
    url: str(c['url']),
    bodyType: (['none', 'form', 'json', 'raw'] as const).find((b) => b === bodyType) ?? 'none',
    query: pairs(c['query']),
    body: pairs(c['body']),
    rawBody: str(c['rawBody']),
    rawContentType: str(c['rawContentType'], 'application/json'),
    headers: pairs(c['headers']),
    authType: AUTH_TYPES.find((a) => a === type) ?? 'none',
    authUsername: str(auth['username']),
    authName: str(auth['name']),
    authPrefix: str(auth['prefix']),
    secretNames: Array.isArray(c['secretNames']) ? (c['secretNames'] as string[]).join(', ') : '',
    phoneFormat: phone === 'e164' || phone === 'local' ? phone : 'intl',
    countryCode: str(c['countryCode'], '880'),
    sender: str(c['sender']),
    unicodeMode: mode === 'auto' || mode === 'always' ? mode : 'never',
    unicodeParams: pairs(unicode['params']),
    successStatuses: Array.isArray(success['statuses'])
      ? (success['statuses'] as number[]).join(', ')
      : '',
    bodyContains: str(success['bodyContains']),
    jsonPath: str(success['jsonPath']),
    jsonEquals: str(success['jsonEquals']),
    messageIdPath: str(c['messageIdPath']),
    messageIdRegex: str(c['messageIdRegex']),
    timeoutMs: num(c['timeoutMs'], 15_000),
    maxParts: num(c['maxParts'], 5),
    secrets: {},
  };
}

const list = (text: string) =>
  text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const cleanPairs = (ps: Pair[]) =>
  ps.filter((p) => p.key.trim()).map((p) => ({ key: p.key.trim(), value: p.value }));

export function smsConfig(f: SmsForm): Record<string, unknown> {
  const auth =
    f.authType === 'basic'
      ? { type: 'basic', username: f.authUsername.trim() }
      : f.authType === 'header'
        ? { type: 'header', name: f.authName.trim(), prefix: f.authPrefix }
        : f.authType === 'query'
          ? { type: 'query', name: f.authName.trim() }
          : { type: f.authType };
  return {
    method: f.method,
    url: f.url.trim(),
    bodyType: f.method === 'GET' ? 'none' : f.bodyType,
    query: cleanPairs(f.query),
    body: cleanPairs(f.body),
    rawBody: f.rawBody,
    rawContentType: f.rawContentType.trim() || 'application/json',
    headers: cleanPairs(f.headers),
    auth,
    secretNames: list(f.secretNames),
    phoneFormat: f.phoneFormat,
    countryCode: f.countryCode.trim(),
    sender: f.sender.trim(),
    unicode: { mode: f.unicodeMode, params: cleanPairs(f.unicodeParams) },
    success: {
      statuses: list(f.successStatuses)
        .map(Number)
        .filter((n) => Number.isInteger(n)),
      bodyContains: f.bodyContains,
      jsonPath: f.jsonPath.trim(),
      jsonEquals: f.jsonEquals,
    },
    messageIdPath: f.messageIdPath.trim(),
    messageIdRegex: f.messageIdRegex,
    timeoutMs: Number(f.timeoutMs),
    maxParts: Number(f.maxParts),
  };
}

/** The secret fields the SMS setup needs: the authentication's plus the named ones. */
export function smsSecretNames(f: Pick<SmsForm, 'authType' | 'secretNames'>): string[] {
  const auth: Record<AuthType, string[]> = {
    none: [],
    basic: ['password'],
    bearer: ['token'],
    header: ['apiKey'],
    query: ['apiKey'],
  };
  return [...new Set([...auth[f.authType], ...list(f.secretNames)])];
}

/** Secrets to send: typed values replace; empty ones are left out (keeps the saved value). */
export function secretsUpdate(
  values: Record<string, string>,
  names: readonly string[],
  cleared: ReadonlySet<string>,
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const name of names) {
    if (cleared.has(name)) out[name] = null;
    else if (values[name]) out[name] = values[name]!;
  }
  return out;
}

/** `config.success.jsonPath` → `jsonPath` (the form field), or null when it has no field. */
export function formFieldOf(path: string): string | null {
  const parts = path.replace(/^config\./, '').split(/[.[]/);
  const [head, sub] = parts;
  const map: Record<string, string> = {
    'success.statuses': 'successStatuses',
    'success.bodyContains': 'bodyContains',
    'success.jsonPath': 'jsonPath',
    'success.jsonEquals': 'jsonEquals',
    'auth.username': 'authUsername',
    'auth.name': 'authName',
    'auth.prefix': 'authPrefix',
    'unicode.params': 'unicodeParams',
    'unicode.mode': 'unicodeMode',
  };
  if (head && sub && map[`${head}.${sub}`]) return map[`${head}.${sub}`]!;
  return head && !path.startsWith('secrets') ? head : null;
}

export const STATUS_TONES: Record<MessageStatusValue, 'info' | 'warning' | 'success' | 'danger'> = {
  queued: 'info',
  sending: 'warning',
  sent: 'success',
  failed: 'danger',
};

export const STATUS_KEYS: Record<MessageStatusValue, MessageKey> = {
  queued: 'admin.messageLog.status.queued',
  sending: 'admin.messageLog.status.sending',
  sent: 'admin.messageLog.status.sent',
  failed: 'admin.messageLog.status.failed',
};
