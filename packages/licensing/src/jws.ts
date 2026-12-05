// Compact JWS with EdDSA (Ed25519) — licenses, signed server responses, packages (docs/05 §3.1,
// 04 §7). `base64url(header).base64url(payload).base64url(signature)`, header `{alg, kid}`.
// Signing goes through a `sign` function so the private key can live in a KMS (P3-03); this
// module only ever sees public keys when verifying. node:crypto only, no dependencies.
import { createPublicKey, type KeyObject, verify as edVerify } from 'node:crypto';

export interface JwsHeader {
  alg: 'EdDSA';
  kid: string;
  /** e.g. `nexus-license+jws`, `nexus-heartbeat+jws` — what the payload is (no cross-use). */
  typ?: string;
}

const b64u = (data: Buffer | string) => Buffer.from(data).toString('base64url');

export class JwsError extends Error {
  constructor(
    readonly code: 'malformed' | 'unknown_kid' | 'bad_signature' | 'wrong_type',
    message: string,
  ) {
    super(message);
    this.name = 'JwsError';
  }
}

/** Builds a compact JWS; `sign` returns the raw 64-byte Ed25519 signature of the signing input. */
export async function signJws(
  header: JwsHeader,
  payload: unknown,
  sign: (input: Buffer) => Promise<Buffer> | Buffer,
): Promise<string> {
  const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  const signature = await sign(Buffer.from(input, 'ascii'));
  return `${input}.${b64u(signature)}`;
}

/** Public keys by `kid` (PEM/SPKI strings or KeyObjects): several, so keys can rotate. */
export type PublicKeySet = Readonly<Record<string, string | KeyObject>>;

function keyOf(keys: PublicKeySet, kid: string): KeyObject | null {
  const k = keys[kid];
  if (!k) return null;
  return typeof k === 'string' ? createPublicKey(k) : k;
}

/** Splits and checks a compact JWS; returns the decoded header and payload. Throws JwsError. */
export function verifyJws<T = unknown>(
  token: string,
  keys: PublicKeySet,
  expectedType?: string,
): { header: JwsHeader; payload: T } {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]*$/.test(p)))
    throw new JwsError('malformed', 'Not a compact JWS');
  const [h, p, s] = parts as [string, string, string];
  let header: JwsHeader;
  let payload: T;
  try {
    header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as JwsHeader;
    payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as T;
  } catch {
    throw new JwsError('malformed', 'The JWS header or payload is not JSON');
  }
  if (header.alg !== 'EdDSA' || typeof header.kid !== 'string')
    throw new JwsError('malformed', 'Only EdDSA with a kid is accepted');
  if (expectedType !== undefined && header.typ !== expectedType)
    throw new JwsError('wrong_type', `Expected a ${expectedType}`);
  const key = keyOf(keys, header.kid);
  if (!key) throw new JwsError('unknown_kid', `Unknown signing key "${header.kid}"`);
  const ok = edVerify(null, Buffer.from(`${h}.${p}`, 'ascii'), key, Buffer.from(s, 'base64url'));
  if (!ok) throw new JwsError('bad_signature', 'The signature does not match');
  return { header, payload };
}

/** Deterministic JSON (sorted keys) — what agents sign for heartbeats. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** Verifies a detached Ed25519 signature (base64url) over bytes with a PEM/SPKI public key. */
export function verifyDetached(
  data: string | Buffer,
  signatureB64u: string,
  publicKeyPem: string,
): boolean {
  try {
    return edVerify(
      null,
      Buffer.from(data),
      createPublicKey(publicKeyPem),
      Buffer.from(signatureB64u, 'base64url'),
    );
  } catch {
    return false;
  }
}
