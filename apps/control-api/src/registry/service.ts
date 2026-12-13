// Registry access (docs/10 §6, P9-04). Runtime images live in our self-hosted registry
// (Distribution). It trusts this service as its token server: `docker login` / the agent send
// Basic credentials (a per-instance pull token, or CI's publisher token) to GET /v1/registry/token,
// and get a short-lived ES256 JWT that the registry checks with our public key (its
// `auth.token.jwks` file, written by `pnpm registry:key`). A revoked
// token, or a suspended/retired instance, gets nothing — that's how a client loses image access.
// The token itself is shown once; only its SHA-256 is stored.
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type JsonWebKey,
  type KeyObject,
  randomBytes,
  randomUUID,
  sign,
} from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { AppError } from '@nexus/contracts';
import type { RegistryToken } from '@nexus/control-contracts';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { type Actor, audit, notFound } from '../audit.js';
import type { ControlDb } from '../db/client.js';
import { instances, registryTokens } from '../db/schema.js';

type Row = typeof registryTokens.$inferSelect;

export interface RegistryAuthConfig {
  /** EC P-256 private key (PEM) that signs the registry tokens. */
  keyPem: string;
  /** `auth.token.issuer` of the registry. */
  issuer: string;
  /** `auth.token.service` of the registry (the JWT audience). */
  service: string;
  /** Repositories under this namespace are ours (`nexus/erp-api`). */
  namespace: string;
  /** Token lifetime. */
  ttlSeconds?: number;
}

/** Reads the key file named in the config; null when registry auth is off. */
export function registryAuthFromFiles(input: {
  keyFile?: string | undefined;
  issuer: string;
  service: string;
  namespace: string;
}): RegistryAuthConfig | null {
  if (!input.keyFile) return null;
  return {
    keyPem: readFileSync(input.keyFile, 'utf8'),
    issuer: input.issuer,
    service: input.service,
    namespace: input.namespace,
  };
}

/** RFC 7638 thumbprint of an EC public key — the `kid` the registry looks up in its JWKS. */
export function jwkThumbprint(jwk: JsonWebKey): string {
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  return createHash('sha256').update(canonical).digest('base64url');
}

/** The JWK Set the registry trusts (`auth.token.jwks`). */
export function registryJwks(keyPem: string): { keys: JsonWebKey[] } {
  const jwk = createPublicKey(createPrivateKey(keyPem)).export({ format: 'jwk' });
  return { keys: [{ ...jwk, kid: jwkThumbprint(jwk), alg: 'ES256', use: 'sig' }] };
}

/**
 * Creates `<dir>/token.key.pem` (EC P-256) unless it exists, and writes `<dir>/jwks.json` for
 * the registry. Returns the two paths.
 */
export function ensureRegistryKey(dir: string): { keyFile: string; jwksFile: string } {
  mkdirSync(dir, { recursive: true });
  const keyFile = join(dir, 'token.key.pem');
  if (!existsSync(keyFile)) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  }
  const jwksFile = join(dir, 'jwks.json');
  writeFileSync(
    jwksFile,
    `${JSON.stringify(registryJwks(readFileSync(keyFile, 'utf8')), null, 2)}\n`,
  );
  return { keyFile, jwksFile };
}

export interface RegistryGrant {
  token: string;
  access_token: string;
  expires_in: number;
  issued_at: string;
}

interface Access {
  type: string;
  name: string;
  actions: string[];
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** The `docker login` user name of a token: the instance id, or `publisher`. */
export const registryUsername = (row: Pick<Row, 'kind' | 'instanceId'>) =>
  row.kind === 'instance' ? `instance-${row.instanceId}` : 'publisher';

function view(row: Row): RegistryToken {
  return {
    id: row.id,
    kind: row.kind as RegistryToken['kind'],
    instanceId: row.instanceId,
    label: row.label,
    prefix: row.prefix,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    revokeReason: row.revokeReason,
    createdAt: row.createdAt.toISOString(),
  };
}

/** `repository:nexus/erp-api:pull,push` → access request; other scope types are dropped. */
export function parseScope(scope: string): Access | null {
  const first = scope.indexOf(':');
  const last = scope.lastIndexOf(':');
  if (first <= 0 || last <= first) return null;
  const type = scope.slice(0, first);
  const name = scope.slice(first + 1, last);
  const actions = scope
    .slice(last + 1)
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);
  if (type !== 'repository' || !name) return null;
  return { type, name, actions };
}

/** Basic credentials from an Authorization header. */
export function basicCredentials(
  header: string | undefined,
): { user: string; secret: string } | null {
  const match = /^Basic\s+(\S+)$/i.exec(header ?? '');
  if (!match) return null;
  const decoded = Buffer.from(match[1]!, 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  if (colon < 0) return null;
  return { user: decoded.slice(0, colon), secret: decoded.slice(colon + 1) };
}

export class RegistryTokenService {
  private readonly key: KeyObject | null;
  private readonly kid: string;

  constructor(
    private readonly db: ControlDb,
    private readonly auth: RegistryAuthConfig | null,
    private readonly now: () => Date = () => new Date(),
  ) {
    if (!auth) {
      this.key = null;
      this.kid = '';
      return;
    }
    this.key = createPrivateKey(auth.keyPem);
    if (
      this.key.asymmetricKeyType !== 'ec' ||
      this.key.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
    )
      throw new Error('The registry token key must be an EC P-256 key (ES256)');
    this.kid = jwkThumbprint(createPublicKey(this.key).export({ format: 'jwk' }));
  }

  /** Whether the token endpoint is served (the key is configured). */
  get enabled(): boolean {
    return this.key !== null;
  }

  async list(instanceId: string | null): Promise<RegistryToken[]> {
    const rows = await this.db
      .select()
      .from(registryTokens)
      .where(
        and(
          isNull(registryTokens.deletedAt),
          instanceId
            ? eq(registryTokens.instanceId, instanceId)
            : eq(registryTokens.kind, 'publisher'),
        ),
      )
      .orderBy(desc(registryTokens.createdAt));
    return rows.map(view);
  }

  /** Issues a token for an instance (pull) or for CI (`instanceId` null: publisher, push). */
  async issue(
    instanceId: string | null,
    label: string,
    actor: Actor,
  ): Promise<{ registryToken: RegistryToken; token: string; username: string }> {
    return this.db.transaction(async (tx) => {
      if (instanceId) {
        const [inst] = await tx
          .select({ id: instances.id, status: instances.status })
          .from(instances)
          .where(and(eq(instances.id, instanceId), isNull(instances.deletedAt)));
        if (!inst) throw notFound('Instance');
        if (inst.status === 'retired')
          throw new AppError('INVALID_STATE', 'A retired instance gets no registry access');
      }
      const token = `nxr_${randomBytes(32).toString('base64url')}`;
      const at = this.now();
      const [row] = await tx
        .insert(registryTokens)
        .values({
          kind: instanceId ? 'instance' : 'publisher',
          instanceId,
          label,
          tokenHash: sha256(token),
          prefix: token.slice(0, 10),
          createdAt: at,
          createdBy: actor.userId,
          updatedAt: at,
          updatedBy: actor.userId,
        })
        .returning();
      await audit(
        tx,
        actor,
        {
          action: 'registry_token.issue',
          entity: 'registry_token',
          entityId: row!.id,
          after: { kind: row!.kind, instanceId, label, prefix: row!.prefix },
        },
        at,
      );
      return { registryToken: view(row!), token, username: registryUsername(row!) };
    });
  }

  /** `may` says whether the actor may revoke that kind (instance vs publisher permission). */
  async revoke(
    id: string,
    reason: string,
    actor: Actor,
    may: (kind: RegistryToken['kind']) => boolean = () => true,
  ): Promise<RegistryToken> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(registryTokens)
        .where(and(eq(registryTokens.id, id), isNull(registryTokens.deletedAt)));
      if (!row) throw notFound('Registry token');
      if (!may(row.kind as RegistryToken['kind']))
        throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
      if (row.revokedAt) return view(row);
      const at = this.now();
      const [updated] = await tx
        .update(registryTokens)
        .set({
          revokedAt: at,
          revokedBy: actor.userId,
          revokeReason: reason,
          updatedAt: at,
          updatedBy: actor.userId,
          version: row.version + 1,
        })
        .where(eq(registryTokens.id, id))
        .returning();
      await audit(
        tx,
        actor,
        {
          action: 'registry_token.revoke',
          entity: 'registry_token',
          entityId: id,
          before: { revokedAt: null },
          after: { revokedAt: at.toISOString(), reason },
        },
        at,
      );
      return view(updated!);
    });
  }

  /**
   * The registry's token endpoint: checks the Basic credentials and grants the requested
   * repository scopes the token allows (instances pull, the publisher pulls and pushes; only
   * repositories under our namespace). A scope it may not have is left out, as the spec says.
   */
  async grant(
    authorization: string | undefined,
    query: { service?: string | undefined; scope: string[] },
  ): Promise<RegistryGrant> {
    if (!this.key || !this.auth) throw notFound('Registry token service');
    const creds = basicCredentials(authorization);
    if (!creds) throw new AppError('UNAUTHENTICATED', 'Registry credentials are required');
    const [row] = await this.db
      .select()
      .from(registryTokens)
      .where(
        and(eq(registryTokens.tokenHash, sha256(creds.secret)), isNull(registryTokens.deletedAt)),
      );
    if (!row || row.revokedAt || creds.user !== registryUsername(row))
      throw new AppError('UNAUTHENTICATED', 'The registry credentials are not valid');
    if (row.instanceId) {
      const [inst] = await this.db
        .select({ status: instances.status, deletedAt: instances.deletedAt })
        .from(instances)
        .where(eq(instances.id, row.instanceId));
      if (!inst || inst.deletedAt || !['pending', 'active'].includes(inst.status))
        throw new AppError('FORBIDDEN', 'This instance has no registry access');
    }
    if (query.service && query.service !== this.auth.service)
      throw new AppError('BAD_REQUEST', 'Unknown registry service');

    const allowed = row.kind === 'publisher' ? ['pull', 'push'] : ['pull'];
    const access: Access[] = [];
    for (const scope of query.scope) {
      const wanted = parseScope(scope);
      if (!wanted || !wanted.name.startsWith(`${this.auth.namespace}/`)) continue;
      const actions = wanted.actions.filter((a) => allowed.includes(a));
      if (actions.length) access.push({ ...wanted, actions });
    }

    const at = this.now();
    const ttl = this.auth.ttlSeconds ?? 300;
    const iat = Math.floor(at.getTime() / 1000);
    const header = { alg: 'ES256', typ: 'JWT', kid: this.kid };
    const claims = {
      iss: this.auth.issuer,
      sub: creds.user,
      aud: this.auth.service,
      iat,
      nbf: iat - 5,
      exp: iat + ttl,
      jti: randomUUID(),
      access,
    };
    const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
    const signature = sign('sha256', Buffer.from(input), {
      key: this.key,
      dsaEncoding: 'ieee-p1363',
    });
    const token = `${input}.${b64url(signature)}`;
    await this.db
      .update(registryTokens)
      .set({ lastUsedAt: at })
      .where(eq(registryTokens.id, row.id));
    return { token, access_token: token, expires_in: ttl, issued_at: at.toISOString() };
  }
}
