// Release registry (docs/04 §5, §3.2; P3-14). A release record pins a runtime version: its image
// digests, changelog, channel and a SNAPSHOT of the module manifests it ships. Studio validates an
// instance's draft against the snapshot of the version that instance runs, so a package built
// today still loads on an instance that hasn't upgraded. Publishing signs a release manifest with
// the release key (separate from license/package keys, 04 §7); yanking keeps the record (audit)
// but stops it from being offered.
import { createHash } from 'node:crypto';

import { AppError } from '@nexus/contracts';
import type { Release } from '@nexus/control-contracts';
import { canonicalJson, type ModuleManifest, ModuleManifestSchema } from '@nexus/core-metadata';
import { compareVersions, RELEASE_JWS_TYPE } from '@nexus/licensing';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import { type Actor, audit, duplicateOn, notFound } from '../audit.js';
import { CATALOG_MANIFESTS, CATALOG_RUNTIME_VERSION } from '../catalog/manifests.js';
import type { ControlDb } from '../db/client.js';
import { instances, instanceUpdates, licenseAlerts, releases } from '../db/schema.js';
import type { Signer } from '../signing/keyring.js';

export { RELEASE_JWS_TYPE } from '@nexus/licensing';

type ReleaseRow = typeof releases.$inferSelect;

export interface CreateReleaseInput {
  version: string;
  channel: 'stable' | 'beta';
  changelog: string;
  imageDigests: Record<string, string>;
  minDbVersion?: string | undefined;
  /** The manifests of that build (CI sends them); default = this build's when versions match. */
  manifests?: unknown[] | undefined;
}

const hashOf = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');

export { compareVersions } from '@nexus/licensing';

export class ReleaseService {
  private readonly cache = new Map<string, readonly ModuleManifest[]>();

  constructor(
    private readonly db: ControlDb,
    private readonly signer: Signer,
    private readonly now: () => Date = () => new Date(),
    /** This build (tests may pretend to be another one). */
    private readonly build: { version: string; manifests: readonly ModuleManifest[] } = {
      version: CATALOG_RUNTIME_VERSION,
      manifests: CATALOG_MANIFESTS,
    },
  ) {}

  private view(row: ReleaseRow, count: number): Release {
    const manifests = row.manifests as { key: string; version?: string }[];
    return {
      id: row.id,
      version: row.releaseVersion,
      channel: row.channel as Release['channel'],
      changelog: row.changelog,
      imageDigests: row.imageDigests,
      minDbVersion: row.minDbVersion,
      manifestHash: row.manifestHash,
      modules: manifests.map((m) => ({ key: m.key, version: m.version ?? '1.0.0' })),
      kid: row.kid,
      status: row.status as Release['status'],
      releasedAt: row.releasedAt?.toISOString() ?? null,
      yankedReason: row.yankedReason,
      instances: count,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private async counts(): Promise<Map<string, number>> {
    const rows = await this.db
      .select({ v: instances.runtimeVersion, n: sql<number>`count(*)::int` })
      .from(instances)
      .where(isNull(instances.deletedAt))
      .groupBy(instances.runtimeVersion);
    return new Map(rows.filter((r) => r.v).map((r) => [r.v!, r.n]));
  }

  /** Registers this build's release (draft) if the registry doesn't know it yet. */
  async ensureCurrent(): Promise<void> {
    const [row] = await this.db
      .select({ id: releases.id })
      .from(releases)
      .where(eq(releases.releaseVersion, this.build.version));
    if (row) return;
    await this.db
      .insert(releases)
      .values({
        releaseVersion: this.build.version,
        channel: 'stable',
        changelog: 'Registered automatically from the running build.',
        manifests: this.build.manifests as unknown as unknown[],
        manifestHash: hashOf(this.build.manifests),
        createdAt: this.now(),
        updatedAt: this.now(),
      })
      .onConflictDoNothing();
  }

  async list(): Promise<Release[]> {
    const [rows, counts] = await Promise.all([
      this.db.select().from(releases).where(isNull(releases.deletedAt)),
      this.counts(),
    ]);
    return rows
      .sort((a, b) => compareVersions(b.releaseVersion, a.releaseVersion))
      .map((r) => this.view(r, counts.get(r.releaseVersion) ?? 0));
  }

  async create(input: CreateReleaseInput, actor: Actor): Promise<Release> {
    let manifests: ModuleManifest[];
    if (input.manifests) {
      const parsed = input.manifests.map((m) => ModuleManifestSchema.safeParse(m));
      const bad = parsed.findIndex((p) => !p.success);
      if (bad >= 0) {
        throw new AppError('VALIDATION_FAILED', 'A module manifest is not valid', {
          details: [
            { path: `manifests.${bad}`, code: 'invalid', message: 'Not a module manifest' },
          ],
        });
      }
      manifests = parsed.map((p) => p.data!);
    } else if (input.version === this.build.version) {
      manifests = [...this.build.manifests];
    } else {
      throw new AppError(
        'BUSINESS_RULE',
        `Send the module manifests of ${input.version}: this server runs ${this.build.version}`,
        { rule: 'manifests_required' },
      );
    }
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(releases)
        .values({
          releaseVersion: input.version,
          channel: input.channel,
          changelog: input.changelog,
          imageDigests: input.imageDigests,
          minDbVersion: input.minDbVersion ?? null,
          manifests: manifests,
          manifestHash: hashOf(manifests),
          createdAt: this.now(),
          createdBy: actor.userId,
          updatedAt: this.now(),
          updatedBy: actor.userId,
        })
        .returning()
        .catch((error: unknown) =>
          duplicateOn(error, 'version', 'This version is already registered'),
        );
      await audit(
        tx,
        actor,
        {
          action: 'release_created',
          entity: 'release',
          entityId: row!.id,
          after: { version: input.version, channel: input.channel },
        },
        this.now(),
      );
      return this.view(row!, 0);
    });
  }

  private async row(id: string): Promise<ReleaseRow> {
    const [row] = await this.db.select().from(releases).where(eq(releases.id, id));
    if (!row) throw notFound('Release');
    return row;
  }

  /** Signs the release manifest with the release key and makes it available. */
  async publish(id: string, actor: Actor): Promise<Release> {
    const current = await this.row(id);
    if (current.status !== 'draft')
      throw new AppError('BUSINESS_RULE', 'Only a draft release can be published', {
        rule: 'not_draft',
      });
    const releasedAt = this.now();
    const { token, kid } = await this.signer.sign('release', RELEASE_JWS_TYPE, {
      version: current.releaseVersion,
      channel: current.channel,
      imageDigests: current.imageDigests,
      manifestHash: current.manifestHash,
      minDbVersion: current.minDbVersion,
      releasedAt: releasedAt.toISOString(),
    });
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(releases)
        .set({
          status: 'published',
          token,
          kid,
          releasedAt,
          updatedAt: this.now(),
          updatedBy: actor.userId,
          version: sql`${releases.version} + 1`,
        })
        .where(and(eq(releases.id, id), eq(releases.status, 'draft')))
        .returning();
      if (!row) throw notFound('Draft release');
      await audit(
        tx,
        actor,
        { action: 'release_published', entity: 'release', entityId: id, after: { kid } },
        this.now(),
      );
      return this.view(row, (await this.counts()).get(row.releaseVersion) ?? 0);
    });
  }

  async yank(id: string, reason: string, actor: Actor): Promise<Release> {
    await this.row(id);
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(releases)
        .set({
          status: 'yanked',
          yankedReason: reason,
          updatedAt: this.now(),
          updatedBy: actor.userId,
          version: sql`${releases.version} + 1`,
        })
        .where(eq(releases.id, id))
        .returning();
      await audit(
        tx,
        actor,
        { action: 'release_yanked', entity: 'release', entityId: id, after: { reason } },
        this.now(),
      );
      return this.view(row!, (await this.counts()).get(row!.releaseVersion) ?? 0);
    });
  }

  // ---------------------------------------------------------- rollout (10 §5, P9-06)

  /**
   * The release an instance's agent should install next: the newest published release of the
   * instance's channel (beta instances also get stable) newer than `current` — or exactly
   * `wanted` when the client's admin asks for a (newer) version; never a downgrade — going back is
   * the updater's local rollback. A release whose `minDbVersion` is above
   * `current` can't be reached in one step: the newest one that can is offered first.
   */
  async offerFor(
    instanceId: string,
    current: string,
    wanted?: string,
  ): Promise<{ version: string; release: string; changelog: string } | null> {
    const [inst] = await this.db
      .select({ channel: instances.channel, status: instances.status })
      .from(instances)
      .where(eq(instances.id, instanceId));
    if (!inst || inst.status !== 'active') return null;
    const channels = inst.channel === 'beta' ? ['stable', 'beta'] : ['stable'];
    const rows = await this.db
      .select()
      .from(releases)
      .where(and(eq(releases.status, 'published'), isNull(releases.deletedAt)));
    const reachable = (r: ReleaseRow) =>
      !r.minDbVersion || compareVersions(current, r.minDbVersion) >= 0;
    const candidates = rows
      .filter((r) => r.token && channels.includes(r.channel))
      .filter((r) => compareVersions(r.releaseVersion, current) > 0)
      .filter((r) => (wanted ? r.releaseVersion === wanted : reachable(r)))
      .sort((a, b) => compareVersions(b.releaseVersion, a.releaseVersion));
    const pick = candidates[0];
    if (!pick) return null;
    return { version: pick.releaseVersion, release: pick.token!, changelog: pick.changelog };
  }

  /**
   * An update attempt as the agent reports it: recorded; a rolled back or failed attempt opens
   * one critical `update_failed` alert, a later successful update resolves it.
   */
  async reportUpdate(
    instanceId: string,
    licenseId: string | null,
    report: {
      fromVersion: string | null;
      version: string;
      status: 'applied' | 'rolled_back' | 'failed';
      error?: string | undefined;
      backupId?: string | undefined;
    },
    ip: string | null,
  ): Promise<void> {
    const at = this.now();
    await this.db.transaction(async (tx) => {
      await tx.insert(instanceUpdates).values({
        instanceId,
        licenseId,
        fromVersion: report.fromVersion,
        toVersion: report.version,
        status: report.status,
        error: report.error ?? null,
        backupId: report.backupId ?? null,
        ip,
        at,
      });
      if (report.status === 'applied') {
        await tx
          .update(licenseAlerts)
          .set({ resolvedAt: at })
          .where(
            and(
              eq(licenseAlerts.instanceId, instanceId),
              eq(licenseAlerts.kind, 'update_failed'),
              isNull(licenseAlerts.resolvedAt),
            ),
          );
        await tx
          .update(instances)
          .set({ runtimeVersion: report.version })
          .where(eq(instances.id, instanceId));
      } else {
        await tx
          .insert(licenseAlerts)
          .values({
            kind: 'update_failed',
            instanceId,
            licenseId,
            severity: 'critical',
            details: {
              fromVersion: report.fromVersion,
              toVersion: report.version,
              status: report.status,
              error: report.error ?? null,
            },
            createdAt: at,
          })
          .onConflictDoNothing();
      }
    });
  }

  /** The latest published stable release (version drift is measured against it). */
  async latestStable(): Promise<string | null> {
    const rows = await this.db
      .select({ v: releases.releaseVersion })
      .from(releases)
      .where(
        and(
          eq(releases.status, 'published'),
          eq(releases.channel, 'stable'),
          isNull(releases.deletedAt),
        ),
      )
      .orderBy(desc(releases.releasedAt));
    return (
      rows
        .map((r) => r.v)
        .sort(compareVersions)
        .pop() ?? null
    );
  }

  /**
   * The base Studio validates against for an instance on `version`: that release's manifest
   * snapshot; unknown or yanked versions fall back to this build (a new instance, no heartbeat).
   */
  async manifestsFor(
    version: string | null,
  ): Promise<{ version: string; manifests: readonly ModuleManifest[] }> {
    const v = version ?? this.build.version;
    if (v === this.build.version) return { version: v, manifests: this.build.manifests };
    const cached = this.cache.get(v);
    if (cached) return { version: v, manifests: cached };
    const [row] = await this.db
      .select({ manifests: releases.manifests, status: releases.status })
      .from(releases)
      .where(and(eq(releases.releaseVersion, v), isNull(releases.deletedAt)));
    if (!row || row.status === 'yanked')
      return { version: this.build.version, manifests: this.build.manifests };
    const manifests = row.manifests.map((m) => ModuleManifestSchema.parse(m));
    this.cache.set(v, manifests);
    return { version: v, manifests };
  }
}
