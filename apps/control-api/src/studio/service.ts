// Studio service (docs/04 §3–4, P3-07/P3-12). Per instance: a draft overlay validated with the SAME
// `@nexus/core-metadata` merge the runtime uses, against the base metadata of the instance's
// license selection (its live license, else the active subscription) for this release; publish =
// validate → build `{instanceId, version, overlay, requiresRuntime, hash}` → sign with the package
// key → store. Rollback republishes an older overlay as a new version. Starter templates and
// copying between instances merge operations into a draft. Agents fetch packages and report back.
import { AppError } from '@nexus/contracts';
import type {
  DiffResponse,
  PackageRecord,
  PrintPreviewResponse,
  ReportPreviewResponse,
  StarterTemplate,
  StudioContext,
  StudioIssue,
  ValidateResponse,
} from '@nexus/control-contracts';
import {
  type EffectiveMetadata,
  type FeatureSelection,
  type MergeIssue,
  mergeMetadata,
  metadataPermissions,
  type ModuleManifest,
  type ModuleSet,
  OverlayPackageSchema,
  resolveModules,
  roleTemplateIssues,
  selectionToEnabled,
  studioChecks,
  touchedObjects,
} from '@nexus/core-metadata';
import { lintTemplate } from '@nexus/core-print';
import {
  type LicensePayload,
  overlayHash,
  PACKAGE_JWS_TYPE,
  type PackagePayload,
} from '@nexus/licensing';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';

import { type Actor, audit, duplicateOn, notFound, stale } from '../audit.js';
import { CATALOG_RUNTIME_VERSION } from '../catalog/manifests.js';
import type { CatalogService } from '../catalog/service.js';
import type { ClientService } from '../clients/service.js';
import type { ControlDb, ControlTx } from '../db/client.js';
import {
  configDrafts,
  configPackages,
  licenses,
  starterTemplates,
  subscriptions,
} from '../db/schema.js';
import type { ReleaseService } from '../releases/service.js';
import type { Signer } from '../signing/keyring.js';
import { printPreview, printRoots, reportPreview } from './preview.js';
import { BUILT_IN_TEMPLATES, builtInTemplate } from './starter.js';

type PackageRow = typeof configPackages.$inferSelect;
/** Built-in templates change only with a control-plane release. */
const BUILT_IN_UPDATED_AT = '2026-12-14T00:00:00.000Z';
type Ops = Record<string, unknown>[];

export function packageView(row: PackageRow): PackageRecord {
  return {
    id: row.id,
    version: row.version,
    hash: row.hash,
    kid: row.kid,
    requiresRuntime: row.requiresRuntime,
    notes: row.notes,
    status: row.status as PackageRecord['status'],
    rollbackOf: row.rollbackOf,
    operations: Array.isArray(row.overlay['operations'])
      ? (row.overlay['operations'] as unknown[]).length
      : 0,
    report: row.report ?? null,
    publishedAt: row.publishedAt.toISOString(),
    appliedAt: row.appliedAt?.toISOString() ?? null,
  };
}

/** `>=1.0.0 <2.0.0` for runtime 1.0.0: any later runtime of the same major loads it. */
export function requiresRuntimeFor(version: string): string {
  const major = Number(version.split('.')[0] ?? '1');
  return `>=${version} <${major + 1}.0.0`;
}

/** A one-line description of an operation, for diffs. */
function describeOp(op: Record<string, unknown>): { op: string; target: string } {
  const kind = typeof op['op'] === 'string' ? op['op'] : '?';
  const target =
    (typeof op['entity'] === 'string'
      ? op['entity']
      : (op['entity'] as { key?: string } | undefined)?.key) ??
    Object.values(op)
      .map((v) => (v && typeof v === 'object' ? (v as { key?: string }).key : undefined))
      .find(Boolean) ??
    '';
  const field =
    typeof op['field'] === 'string'
      ? op['field']
      : (op['field'] as { key?: string } | undefined)?.key;
  return { op: kind, target: field ? `${target}.${field}` : String(target) };
}

export class StudioService {
  constructor(
    private readonly db: ControlDb,
    private readonly clients: ClientService,
    private readonly catalog: CatalogService,
    private readonly signer: Signer,
    private readonly now: () => Date = () => new Date(),
    /** Per-release manifest snapshots (P3-14); without it, this build's manifests. */
    private readonly releases?: ReleaseService,
  ) {}

  /** The base an instance's draft is validated against: its release's manifests + selection. */
  private async scope(instanceId: string) {
    const { instance, client } = await this.clients.instance(instanceId);
    const { source, selection } = await this.selection(instanceId, client.id);
    const release = this.releases
      ? await this.releases.manifestsFor(instance.runtimeVersion)
      : { version: CATALOG_RUNTIME_VERSION, manifests: this.catalog.manifests };
    const modules = this.modules(selection, release.manifests);
    return { instance, client, source, selection, modules, runtimeVersion: release.version };
  }

  /** The instance's selection: its live license, else the client's active subscription. */
  private async selection(
    instanceId: string,
    clientId: string,
  ): Promise<{ source: 'license' | 'subscription'; selection: FeatureSelection }> {
    const [lic] = await this.db
      .select({ payload: licenses.payload })
      .from(licenses)
      .where(
        and(eq(licenses.instanceId, instanceId), sql`${licenses.status} in ('issued','active')`),
      )
      .orderBy(desc(licenses.issuedAt))
      .limit(1);
    if (lic) {
      const p = lic.payload as unknown as LicensePayload;
      return {
        source: 'license',
        selection: {
          modules: p.modules,
          features: p.features,
          disabledItems: p.disabledItems,
          disabledFeatureData: p.disabledFeatureData,
        },
      };
    }
    const [sub] = await this.db
      .select({ selection: subscriptions.selection })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.clientId, clientId),
          eq(subscriptions.status, 'active'),
          isNull(subscriptions.deletedAt),
        ),
      )
      .orderBy(desc(subscriptions.startsOn))
      .limit(1);
    if (!sub)
      throw new AppError(
        'BUSINESS_RULE',
        'Give the client an active subscription first: Studio works within what they bought',
        { rule: 'no_selection' },
      );
    return {
      source: 'subscription',
      selection: {
        modules: sub.selection.modules,
        features: sub.selection.features,
        disabledItems: sub.selection.disabledItems ?? [],
        disabledFeatureData: sub.selection.disabledFeatureData ?? {},
      },
    };
  }

  private modules(
    selection: FeatureSelection,
    manifests: readonly ModuleManifest[] = this.catalog.manifests,
  ): ModuleSet {
    return resolveModules(manifests, selectionToEnabled(selection));
  }

  private async draftRow(instanceId: string) {
    const [row] = await this.db
      .select()
      .from(configDrafts)
      .where(eq(configDrafts.instanceId, instanceId));
    return row ?? null;
  }

  private async latestPackage(
    tx: ControlTx | ControlDb,
    instanceId: string,
  ): Promise<PackageRow | null> {
    const [row] = await tx
      .select()
      .from(configPackages)
      .where(eq(configPackages.instanceId, instanceId))
      .orderBy(desc(configPackages.version))
      .limit(1);
    return row ?? null;
  }

  /** Merge issues of `operations` for the instance, plus the effective metadata. */
  private check(
    modules: ModuleSet,
    operations: Ops,
    version: number,
    runtimeVersion: string = CATALOG_RUNTIME_VERSION,
  ) {
    const overlay = {
      packageVersion: version,
      requiresRuntime: requiresRuntimeFor(runtimeVersion),
      operations,
    };
    const shape = OverlayPackageSchema.safeParse(overlay);
    if (!shape.success) {
      const issues: StudioIssue[] = shape.error.issues.slice(0, 200).map((i) => ({
        level: 'error',
        ...(i.path[0] === 'operations' && typeof i.path[1] === 'number' ? { op: i.path[1] } : {}),
        path: i.path.join('.'),
        code: i.code,
        message: i.message,
      }));
      return {
        overlay,
        issues,
        metadata: null as ReturnType<typeof mergeMetadata>['metadata'] | null,
      };
    }
    const merged = mergeMetadata(modules.baseMetadata(), shape.data, { modules });
    // Studio-only checks (registered code, required fields on create forms, report columns,
    // role names as approvers, missing Bangla) and print template linting (P3-09..P3-11).
    const extra = merged.errors.length
      ? []
      : [
          ...studioChecks(merged.metadata, {
            codeRefs: modules.codeRefs(),
            touched: touchedObjects(operations),
          }),
          ...printIssues(merged.metadata, touchedObjects(operations)),
          ...roleIssues(merged.metadata, modules, touchedObjects(operations)),
        ];
    const issues: StudioIssue[] = [...merged.errors, ...merged.warnings, ...extra].map((i) => ({
      level: i.level,
      ...(i.op !== undefined ? { op: i.op } : {}),
      path: i.path,
      code: i.code,
      message: i.message,
    }));
    return { overlay: shape.data, issues, metadata: merged.metadata };
  }

  async context(instanceId: string): Promise<StudioContext> {
    const { instance, client, source, selection, modules, runtimeVersion } =
      await this.scope(instanceId);
    const draft = await this.draftRow(instanceId);
    const operations = (draft?.operations ?? []) as Ops;
    const published = await this.latestPackage(this.db, instanceId);
    const { issues, metadata } = this.check(
      modules,
      operations,
      (published?.version ?? 0) + 1,
      runtimeVersion,
    );
    const base = modules.baseMetadata();
    const codeRefs = modules.codeRefs();
    const catalog = modules.catalog(
      metadataPermissions(metadata ?? mergeMetadata(base, null).metadata),
    );
    return {
      instance,
      client,
      runtimeVersion,
      requiresRuntime: requiresRuntimeFor(runtimeVersion),
      selectionSource: source,
      selection,
      baseEntities: base.entities as unknown as Record<string, unknown>[],
      effectiveEntities: (metadata?.entities ?? base.entities) as unknown as Record<
        string,
        unknown
      >[],
      base: { ...base, owners: {} } as unknown as Record<string, unknown>,
      codeRefs: {
        components: codeRefs.components.map(codeRefView),
        hooks: codeRefs.hooks.map(codeRefView),
      },
      permissions: catalog.entries
        .filter((e) => !e.vendorLocked)
        .map((e) => ({ key: e.key, label: e.label, module: e.module })),
      draft: {
        operations,
        version: draft?.version ?? 0,
        updatedAt: draft?.updatedAt.toISOString() ?? null,
      },
      issues,
      published: published ? packageView(published) : null,
    };
  }

  async saveDraft(
    instanceId: string,
    version: number,
    operations: Ops,
    actor: Actor,
  ): Promise<StudioContext> {
    await this.clients.instanceRow(this.db, instanceId);
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(configDrafts)
        .where(eq(configDrafts.instanceId, instanceId))
        .for('update');
      if ((row?.version ?? 0) !== version) throw stale(row?.version ?? 0);
      if (row) {
        await tx
          .update(configDrafts)
          .set({
            operations,
            updatedAt: this.now(),
            updatedBy: actor.userId,
            version: row.version + 1,
          })
          .where(eq(configDrafts.instanceId, instanceId));
      } else {
        await tx.insert(configDrafts).values({
          instanceId,
          operations,
          updatedAt: this.now(),
          updatedBy: actor.userId,
          version: 1,
        });
      }
      await audit(
        tx,
        actor,
        {
          action: 'studio_draft_saved',
          entity: 'instance',
          entityId: instanceId,
          after: { operations: operations.length },
        },
        this.now(),
      );
    });
    return this.context(instanceId);
  }

  async validate(instanceId: string, operations?: Ops): Promise<ValidateResponse> {
    const { modules, runtimeVersion } = await this.scope(instanceId);
    const ops = operations ?? (((await this.draftRow(instanceId))?.operations ?? []) as Ops);
    const published = await this.latestPackage(this.db, instanceId);
    const { overlay, issues } = this.check(
      modules,
      ops,
      (published?.version ?? 0) + 1,
      runtimeVersion,
    );
    const errors = issues.filter((i) => i.level === 'error');
    return {
      ok: errors.length === 0,
      errors,
      warnings: issues.filter((i) => i.level === 'warning'),
      hash: errors.length ? null : overlayHash(overlay),
    };
  }

  /** Signs and stores `operations` as the next version (draft publish or rollback). */
  private async publishOperations(
    instanceId: string,
    operations: Ops,
    notes: string | null,
    actor: Actor,
    rollbackOf: number | null,
  ): Promise<PackageRecord> {
    const { instance, modules, runtimeVersion } = await this.scope(instanceId);
    if (instance.status === 'retired')
      throw new AppError('BUSINESS_RULE', 'This instance is retired', { rule: 'instance_retired' });
    try {
      return await this.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`publish:${instanceId}`}))`);
        const latest = await this.latestPackage(tx, instanceId);
        const version = (latest?.version ?? 0) + 1;
        const { overlay, issues } = this.check(modules, operations, version, runtimeVersion);
        const errors = issues.filter((i) => i.level === 'error');
        if (errors.length) {
          throw new AppError(
            'VALIDATION_FAILED',
            `The configuration has ${errors.length} error(s)`,
            {
              details: errors.slice(0, 100).map((e) => ({
                path: e.op !== undefined ? `operations[${e.op}]` : e.path,
                code: e.code,
                message: e.message,
              })),
            },
          );
        }
        const now = this.now();
        const payload: Omit<PackagePayload, 'kid'> = {
          instanceId,
          version,
          overlay,
          requiresRuntime: overlay.requiresRuntime,
          hash: overlayHash(overlay),
          publishedAt: now.toISOString(),
          notes,
        };
        const { token, kid } = await this.signer.sign('package', PACKAGE_JWS_TYPE, payload);
        const [row] = await tx
          .insert(configPackages)
          .values({
            instanceId,
            version,
            overlay: overlay,
            hash: payload.hash,
            token,
            kid,
            requiresRuntime: overlay.requiresRuntime,
            notes,
            rollbackOf,
            publishedBy: actor.userId,
            publishedAt: now,
          })
          .returning();
        await audit(
          tx,
          actor,
          {
            action: rollbackOf ? 'studio_package_rollback' : 'studio_package_published',
            entity: 'instance',
            entityId: instanceId,
            after: { version, hash: payload.hash, operations: operations.length, kid, rollbackOf },
          },
          now,
        );
        return packageView(row!);
      });
    } catch (error) {
      return duplicateOn(error, 'version', 'Another publish happened at the same time — try again');
    }
  }

  async publish(
    instanceId: string,
    notes: string | undefined,
    actor: Actor,
  ): Promise<PackageRecord> {
    const ops = ((await this.draftRow(instanceId))?.operations ?? []) as Ops;
    return this.publishOperations(instanceId, ops, notes ?? null, actor, null);
  }

  /** Rollback = publish an older package's overlay as a new version (04 §4). */
  async rollback(instanceId: string, version: number, actor: Actor): Promise<PackageRecord> {
    const [old] = await this.db
      .select()
      .from(configPackages)
      .where(and(eq(configPackages.instanceId, instanceId), eq(configPackages.version, version)));
    if (!old) throw notFound('Package');
    const ops = (old.overlay['operations'] ?? []) as Ops;
    return this.publishOperations(
      instanceId,
      ops,
      `Rollback to version ${version}`,
      actor,
      version,
    );
  }

  /** Effective metadata of the draft (or of `operations`), even when it has errors. */
  private async effective(instanceId: string, operations?: Ops) {
    const scope = await this.scope(instanceId);
    const ops = operations ?? (((await this.draftRow(instanceId))?.operations ?? []) as Ops);
    const { metadata } = this.check(scope.modules, ops, 1, scope.runtimeVersion);
    return {
      scope,
      metadata: metadata ?? mergeMetadata(scope.modules.baseMetadata(), null).metadata,
    };
  }

  async printPreview(
    instanceId: string,
    input: { template: unknown; locale: 'en' | 'bn'; sample: number; operations?: Ops | undefined },
  ): Promise<PrintPreviewResponse> {
    const { scope, metadata } = await this.effective(instanceId, input.operations);
    return printPreview(metadata, input, { name: scope.client.name });
  }

  async reportPreview(
    instanceId: string,
    input: { report: unknown; params: Record<string, unknown>; operations?: Ops | undefined },
    advanced: boolean,
  ): Promise<ReportPreviewResponse> {
    const { metadata } = await this.effective(instanceId, input.operations);
    return reportPreview(metadata, input, advanced);
  }

  async packages(instanceId: string): Promise<PackageRecord[]> {
    await this.clients.instanceRow(this.db, instanceId);
    const rows = await this.db
      .select()
      .from(configPackages)
      .where(eq(configPackages.instanceId, instanceId))
      .orderBy(desc(configPackages.version))
      .limit(100);
    return rows.map(packageView);
  }

  /** Operation-level diff of the draft against the last published package. */
  async diff(instanceId: string): Promise<DiffResponse> {
    const draft = ((await this.draftRow(instanceId))?.operations ?? []) as Ops;
    const published = await this.latestPackage(this.db, instanceId);
    const before = ((published?.overlay['operations'] ?? []) as Ops).map((o) => JSON.stringify(o));
    const after = draft.map((o) => JSON.stringify(o));
    const lines: DiffResponse['lines'] = [];
    for (const [i, s] of after.entries())
      if (!before.includes(s)) lines.push({ kind: 'added', ...describeOp(draft[i]!) });
    for (const s of before)
      if (!after.includes(s))
        lines.push({ kind: 'removed', ...describeOp(JSON.parse(s) as Record<string, unknown>) });
    return {
      publishedVersion: published?.version ?? null,
      added: lines.filter((l) => l.kind === 'added').length,
      removed: lines.filter((l) => l.kind === 'removed').length,
      lines,
    };
  }

  // ------------------------------------------------------------ templates & copy

  /** Built-in templates (P9-10) first, then the ones saved from drafts. */
  async templates(): Promise<StarterTemplate[]> {
    const rows = await this.db
      .select()
      .from(starterTemplates)
      .where(isNull(starterTemplates.deletedAt))
      .orderBy(starterTemplates.name);
    return [
      ...BUILT_IN_TEMPLATES.map((t) => ({
        id: null,
        key: t.key,
        name: t.name.en,
        description: t.description.en,
        nameBn: t.name.bn,
        descriptionBn: t.description.bn,
        builtIn: true,
        preset: t.preset,
        operations: t.operations.length,
        updatedAt: BUILT_IN_UPDATED_AT,
      })),
      ...rows.map((r) => ({
        id: r.id,
        key: r.key,
        name: r.name,
        description: r.description,
        nameBn: null,
        descriptionBn: null,
        builtIn: false,
        preset: null,
        operations: r.operations.length,
        updatedAt: r.updatedAt.toISOString(),
      })),
    ];
  }

  async saveTemplate(
    input: { key: string; name: string; description?: string | undefined; fromInstanceId: string },
    actor: Actor,
  ): Promise<StarterTemplate> {
    if (builtInTemplate(input.key))
      throw new AppError('DUPLICATE', 'A built-in template has this key', {
        details: [{ path: 'key', code: 'duplicate', message: 'A built-in template has this key' }],
      });
    const ops = ((await this.draftRow(input.fromInstanceId))?.operations ?? []) as Ops;
    if (!ops.length)
      throw new AppError('BUSINESS_RULE', 'The draft is empty — nothing to save as a template', {
        rule: 'empty_draft',
      });
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(starterTemplates)
          .values({
            key: input.key,
            name: input.name,
            description: input.description ?? null,
            operations: ops,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          })
          .returning();
        await audit(
          tx,
          actor,
          {
            action: 'studio_template_saved',
            entity: 'starter_template',
            entityId: row!.id,
            after: { key: input.key, operations: ops.length },
          },
          this.now(),
        );
        return {
          id: row!.id,
          key: row!.key,
          name: row!.name,
          description: row!.description,
          nameBn: null,
          descriptionBn: null,
          builtIn: false,
          preset: null,
          operations: ops.length,
          updatedAt: row!.updatedAt.toISOString(),
        };
      });
    } catch (error) {
      return duplicateOn(error, 'key', 'A template with this key exists');
    }
  }

  /** Appends a template's operations to the draft (04 §3.4 "Apply starter template"). */
  async applyTemplate(
    instanceId: string,
    key: string,
    version: number,
    actor: Actor,
  ): Promise<StudioContext> {
    const builtIn = builtInTemplate(key);
    let ops: Ops;
    if (builtIn) ops = structuredClone(builtIn.operations);
    else {
      const [tpl] = await this.db
        .select()
        .from(starterTemplates)
        .where(and(eq(starterTemplates.key, key), isNull(starterTemplates.deletedAt)));
      if (!tpl) throw notFound('Template');
      ops = tpl.operations as Ops;
    }
    const current = ((await this.draftRow(instanceId))?.operations ?? []) as Ops;
    return this.saveDraft(instanceId, version, [...current, ...ops], actor);
  }

  /** Replaces the draft with another instance's draft or last published package (e.g. staging → production). */
  async copyFrom(
    instanceId: string,
    fromInstanceId: string,
    source: 'draft' | 'published',
    version: number,
    actor: Actor,
  ): Promise<StudioContext> {
    if (fromInstanceId === instanceId)
      throw new AppError('VALIDATION_FAILED', 'Choose another instance', {
        details: [{ path: 'fromInstanceId', code: 'same', message: 'Same instance' }],
      });
    const from = await this.clients.instanceRow(this.db, fromInstanceId);
    const ops =
      source === 'draft'
        ? (((await this.draftRow(from.id))?.operations ?? []) as Ops)
        : (((await this.latestPackage(this.db, from.id))?.overlay['operations'] ?? []) as Ops);
    return this.saveDraft(instanceId, version, ops, actor);
  }

  // ---------------------------------------------------------------- agent side

  /** The newest published package after `after` for an activated license of this instance. */
  async packageFor(
    instanceId: string,
    after: number,
  ): Promise<{ version: number; package: string } | null> {
    const [row] = await this.db
      .select()
      .from(configPackages)
      .where(and(eq(configPackages.instanceId, instanceId), gt(configPackages.version, after)))
      .orderBy(desc(configPackages.version))
      .limit(1);
    return row ? { version: row.version, package: row.token } : null;
  }

  async reportStatus(
    instanceId: string,
    input: { version: number; status: 'applied' | 'failed'; error?: string | undefined },
    ip: string | null,
  ) {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(configPackages)
        .set({
          status: input.status,
          appliedAt: input.status === 'applied' ? this.now() : null,
          report: input.error ? { error: input.error } : null,
        })
        .where(
          and(eq(configPackages.instanceId, instanceId), eq(configPackages.version, input.version)),
        )
        .returning({ id: configPackages.id });
      if (!row) throw notFound('Package');
      await audit(
        tx,
        { userId: null, meta: { ip, userAgent: 'agent', requestId: 'package-status' } },
        {
          action: `studio_package_${input.status}`,
          entity: 'instance',
          entityId: instanceId,
          after: { version: input.version, ...(input.error ? { error: input.error } : {}) },
        },
        this.now(),
      );
    });
  }
}

const codeRefView = (c: {
  key: string;
  label: { en: string; bn?: string | undefined };
  entity?: string | undefined;
  module: string;
}) => ({
  key: c.key,
  label: c.label.bn ? { en: c.label.en, bn: c.label.bn } : { en: c.label.en },
  ...(c.entity ? { entity: c.entity } : {}),
  module: c.module,
});

/** Grants of the role templates the draft puts that do nothing here or are vendor-locked (P9-10). */
function roleIssues(md: EffectiveMetadata, modules: ModuleSet, touched: Set<string>): MergeIssue[] {
  const catalog = modules.catalog(metadataPermissions(md));
  return roleTemplateIssues(
    md.roleTemplates.filter((r) => touched.has(`roleTemplates:${r.key}`)),
    catalog,
  );
}

/** Template problems of the print templates the draft puts, as merge-style issues. */
function printIssues(md: EffectiveMetadata, touched: ReadonlySet<string>): MergeIssue[] {
  return md.printTemplates
    .filter((p) => touched.has(`printTemplates:${p.key}`))
    .flatMap((p) =>
      lintTemplate(p, { roots: printRoots(md, p.entity) }).map((i) => ({
        level: i.level,
        path: `printTemplates.${p.key}.${i.part}`,
        code: 'invalid' as const,
        message: `Line ${i.line}: ${i.message}`,
      })),
    );
}
