// Effective metadata at runtime (docs/03 §13 steps 5–6, P2-04): base metadata of the licensed
// modules + the active config package, merged once and kept in memory per tenant; the merged
// JSON is also shared through Valkey (`meta:{tenant}:{hash}`) so other instances skip the merge.
// A newly installed package (agent/CLI, owner connection) is noticed within `checkIntervalMs`:
// each check is one indexed read of the active package row.
import {
  canonicalJson,
  type CatalogMessageTemplate,
  type EffectiveMetadata,
  type MergeIssue,
  mergeMetadata,
  metadataHash,
  type ModuleSet,
  type OverlayPackage,
  OverlayPackageSchema,
} from '@nexus/core-metadata';
import { type Database, metaPackages, withTenant } from '@nexus/db';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';

export interface LoadedMetadata {
  metadata: EffectiveMetadata;
  /** SHA-256 of the effective metadata: the cache key and ETag base. */
  hash: string;
  packageVersion: number | null;
  /** Problems found while merging an installed package (they were checked at install). */
  errors: MergeIssue[];
  warnings: MergeIssue[];
}

/** Shared cache of merged metadata JSON (Valkey); optional. */
export interface MetadataCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

export class ValkeyMetadataCache implements MetadataCache {
  constructor(
    private readonly redis: Redis,
    private readonly ttlSeconds = 86_400,
  ) {}
  async get(key: string) {
    try {
      return await this.redis.get(key);
    } catch {
      return null; // fail-safe: merge locally
    }
  }
  async set(key: string, value: string) {
    try {
      await this.redis.set(key, value, 'EX', this.ttlSeconds);
    } catch {
      // ignore: the cache is an optimisation
    }
  }
}

export interface MetadataStoreDeps {
  db: Database;
  modules: ModuleSet;
  cache?: MetadataCache;
  /** How often to look for a newly installed package; default 5 s. */
  checkIntervalMs?: number;
  now?: () => number;
  /** Called when a tenant's effective metadata changed (new permission catalog…). */
  onChange?: (tenantId: string, loaded: LoadedMetadata) => Promise<void> | void;
  /**
   * Re-verifies an installed package (05 §6, P9-02): `null` = no check (dev mode), else the
   * overlay from the verified signed token or why it was refused. A refused package is skipped
   * for the newest older one that verifies (or the base metadata).
   */
  verify?: (row: {
    version: number;
    signed: string | null;
  }) => { ok: true; overlay: unknown } | { ok: false; reason: string } | null;
  /** The metadata check's outcome (ok, or the problems found) — recorded as `metadata`. */
  onIntegrity?: (ok: boolean, problems: string[]) => Promise<void> | void;
}

interface Entry {
  value: LoadedMetadata;
  /** The active package's version when loaded (the value may come from an older one). */
  activeVersion: number | null;
  checkedAt: number;
}

/** How many installed packages to try, newest first, when the active one is refused. */
const FALLBACK_DEPTH = 5;

export class MetadataStore {
  private readonly entries = new Map<string, Entry>();
  private readonly loading = new Map<string, Promise<LoadedMetadata>>();
  private readonly now: () => number;

  constructor(private readonly deps: MetadataStoreDeps) {
    this.now = deps.now ?? Date.now;
  }

  get modules(): ModuleSet {
    return this.deps.modules;
  }

  /** The tenant's effective metadata (merged at most once per package). */
  async get(tenantId: string): Promise<LoadedMetadata> {
    const entry = this.entries.get(tenantId);
    if (entry && this.now() - entry.checkedAt < (this.deps.checkIntervalMs ?? 5_000)) {
      return entry.value;
    }
    const pending = this.loading.get(tenantId);
    if (pending) return pending;
    const work = this.refresh(tenantId, entry).finally(() => this.loading.delete(tenantId));
    this.loading.set(tenantId, work);
    return work;
  }

  /** Forget the tenant's copy (after an install in this process). */
  invalidate(tenantId: string): void {
    this.entries.delete(tenantId);
  }

  private async refresh(tenantId: string, entry: Entry | undefined): Promise<LoadedMetadata> {
    const active = await withTenant({ db: this.deps.db, tenantId }, async (tx) => {
      const [row] = await tx
        .select({ version: metaPackages.version, hash: metaPackages.hash })
        .from(metaPackages)
        .where(and(eq(metaPackages.tenantId, tenantId), eq(metaPackages.status, 'active')))
        .limit(1);
      return row ?? null;
    });
    if (entry && entry.activeVersion === (active?.version ?? null)) {
      entry.checkedAt = this.now();
      return entry.value;
    }
    const value = await this.load(tenantId, active);
    this.entries.set(tenantId, {
      value,
      activeVersion: active?.version ?? null,
      checkedAt: this.now(),
    });
    await this.deps.onChange?.(tenantId, value);
    return value;
  }

  private async load(
    tenantId: string,
    active: { version: number; hash: string } | null,
  ): Promise<LoadedMetadata> {
    if (active && this.deps.verify) return this.loadVerified(tenantId);
    const cacheKey = active ? `meta:${tenantId}:${active.hash}` : null;
    if (cacheKey && this.deps.cache) {
      const hit = await this.deps.cache.get(cacheKey);
      if (hit) return JSON.parse(hit) as LoadedMetadata;
    }
    let overlay: OverlayPackage | null = null;
    if (active) {
      overlay = await withTenant({ db: this.deps.db, tenantId }, async (tx) => {
        const [row] = await tx
          .select({ overlay: metaPackages.overlay })
          .from(metaPackages)
          .where(
            and(eq(metaPackages.tenantId, tenantId), eq(metaPackages.version, active.version)),
          );
        return (row?.overlay ?? null) as OverlayPackage | null;
      });
    }
    const value = await mergeEffective(this.deps.modules, overlay);
    if (cacheKey && this.deps.cache) await this.deps.cache.set(cacheKey, JSON.stringify(value));
    return value;
  }

  /**
   * Licensed installs (05 §6): the overlay comes from each package's verified signed token, never
   * from the database column alone. An edited column is reported; a package whose token doesn't
   * verify is refused and the newest older one that does is used (or the base metadata).
   */
  private async loadVerified(tenantId: string): Promise<LoadedMetadata> {
    const rows = await withTenant({ db: this.deps.db, tenantId }, (tx) =>
      tx
        .select({
          version: metaPackages.version,
          overlay: metaPackages.overlay,
          signed: metaPackages.signed,
          status: metaPackages.status,
        })
        .from(metaPackages)
        .where(and(eq(metaPackages.tenantId, tenantId), ne(metaPackages.status, 'failed')))
        .orderBy(sql`${metaPackages.status} = 'active' desc`, desc(metaPackages.version))
        .limit(FALLBACK_DEPTH),
    );
    // The active package first, then the others newest first.
    const problems: string[] = [];
    let overlay: OverlayPackage | null = null;
    for (const row of rows) {
      const verdict = this.deps.verify!(row);
      if (verdict === null) {
        overlay = row.overlay as OverlayPackage;
        break;
      }
      if (!verdict.ok) {
        problems.push(verdict.reason);
        continue;
      }
      const parsed = OverlayPackageSchema.safeParse(verdict.overlay);
      if (!parsed.success) {
        problems.push(`package v${row.version}: the signed overlay is malformed`);
        continue;
      }
      if (canonicalJson(parsed.data) !== canonicalJson(row.overlay))
        problems.push(
          `package v${row.version}: overlay changed in the database (signed copy used)`,
        );
      overlay = parsed.data;
      break;
    }
    await this.deps.onIntegrity?.(problems.length === 0, problems);
    return mergeEffective(this.deps.modules, overlay);
  }
}

/** Base metadata of `modules` + `overlay`, merged and hashed. */
export async function mergeEffective(
  modules: ModuleSet,
  overlay: OverlayPackage | null,
): Promise<LoadedMetadata> {
  const { metadata, errors, warnings } = mergeMetadata(modules.baseMetadata(), overlay, {
    modules,
  });
  return {
    metadata,
    hash: await metadataHash(metadata),
    packageVersion: metadata.packageVersion,
    errors,
    warnings,
  };
}

/** Notification templates of the effective metadata in the messaging catalog's shape. */
export function effectiveMessageTemplates(loaded: LoadedMetadata): CatalogMessageTemplate[] {
  return loaded.metadata.notificationTemplates.map((t) => {
    const owner = loaded.metadata.owners[`messageTemplates:${t.key}`];
    return { ...t, module: owner?.module ?? 'core_admin', feature: owner?.feature ?? null };
  });
}
