// Module settings and feature flags for the CLIENT (platform settings screen, P2-08). The value
// in force is the client's own (`setting_values`) → else the vendor's package value
// (`setSetting` in Studio) → else the module default. The client changes a module's settings
// with `setting.<module>`; `vendorLocked` settings only change through a package; settings of a
// feature kept read-only can't change. Every change is audited (repository) and checked against
// the setting's type, options and limits.
import { AppError } from '@nexus/contracts';
import {
  type EffectiveMetadata,
  type FeatureFlag,
  resolveText,
  type SettingDefinition,
  settingValueProblem,
} from '@nexus/core-metadata';
import { type Database, defineRepository, settingValues, withTenant } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';
import type { Request } from 'express';

import type { MetadataStore } from '../metadata/store.js';
import { inTransaction } from '../repo-context.js';

const repo = defineRepository({ table: settingValues, entity: 'core.setting' });
const FLAG = 'flag:';
const CACHE_MS = 5_000;

interface ClientValue {
  id: string;
  value: unknown;
  version: number;
}

export class SettingsService {
  private readonly cache = new Map<string, { at: number; values: Map<string, ClientValue> }>();

  constructor(
    private readonly db: Database,
    private readonly metadata: MetadataStore,
    private readonly now: () => number = Date.now,
  ) {}

  private async clientValues(tenantId: string): Promise<Map<string, ClientValue>> {
    const hit = this.cache.get(tenantId);
    if (hit && this.now() - hit.at < CACHE_MS) return hit.values;
    const rows = await withTenant({ db: this.db, tenantId }, (tx) =>
      tx
        .select({
          id: settingValues.id,
          key: settingValues.key,
          value: settingValues.value,
          version: settingValues.version,
        })
        .from(settingValues)
        .where(and(eq(settingValues.tenantId, tenantId), isNull(settingValues.deletedAt))),
    );
    const values = new Map(
      rows.map((r) => [r.key, { id: r.id, value: r.value, version: r.version }]),
    );
    this.cache.set(tenantId, { at: this.now(), values });
    return values;
  }

  /** Every setting's value in force (expressions `settings.*`, module code). */
  async values(tenantId: string): Promise<Record<string, unknown>> {
    const { metadata } = await this.metadata.get(tenantId);
    const client = await this.clientValues(tenantId);
    const out: Record<string, unknown> = {};
    for (const s of metadata.settings) out[s.key] = this.resolve(metadata, client, s).value;
    return out;
  }

  /** Feature flag values in force. */
  async flags(tenantId: string): Promise<Record<string, boolean>> {
    const { metadata } = await this.metadata.get(tenantId);
    const client = await this.clientValues(tenantId);
    return Object.fromEntries(
      metadata.featureFlags.map((f) => [f.key, this.flag(metadata, client, f).value]),
    );
  }

  private resolve(md: EffectiveMetadata, client: Map<string, ClientValue>, s: SettingDefinition) {
    const own = client.get(s.key);
    if (own && !s.vendorLocked)
      return { value: own.value, source: 'client' as const, version: own.version };
    if (s.key in md.settingValues)
      return {
        value: md.settingValues[s.key],
        source: 'package' as const,
        version: own?.version ?? null,
      };
    return { value: s.default, source: 'default' as const, version: own?.version ?? null };
  }

  private flag(md: EffectiveMetadata, client: Map<string, ClientValue>, f: FeatureFlag) {
    const own = client.get(`${FLAG}${f.key}`);
    if (own && typeof own.value === 'boolean')
      return { value: own.value, source: 'client' as const, version: own.version };
    const pkg = md.settingValues[`${FLAG}${f.key}`];
    if (typeof pkg === 'boolean')
      return { value: pkg, source: 'package' as const, version: own?.version ?? null };
    return { value: f.default, source: 'default' as const, version: own?.version ?? null };
  }

  /** The settings screen: modules the user may configure, with every value and its source. */
  async list(req: Request) {
    const tenantId = req.ctx.tenantId!;
    const { metadata } = await this.metadata.get(tenantId);
    const client = await this.clientValues(tenantId);
    const modules = new Map<string, { settings: unknown[]; flags: unknown[] }>();
    const entry = (module: string) => {
      let m = modules.get(module);
      if (!m) modules.set(module, (m = { settings: [], flags: [] }));
      return m;
    };
    const canModule = new Map<string, boolean>();
    const can = async (module: string) => {
      if (!canModule.has(module)) canModule.set(module, await req.ctx.can(`setting.${module}`));
      return canModule.get(module)!;
    };
    for (const s of metadata.settings) {
      const module = s.key.split('.')[0]!;
      if (!(await can(module))) continue;
      const r = this.resolve(metadata, client, s);
      const readonly = metadata.readonly.includes(`settings:${s.key}`);
      entry(module).settings.push({
        key: s.key,
        type: s.type,
        label: s.label,
        ...(s.help ? { help: s.help } : {}),
        group: s.group ?? null,
        ...(s.options ? { options: s.options } : {}),
        ...(s.min !== undefined ? { min: s.min } : {}),
        ...(s.max !== undefined ? { max: s.max } : {}),
        default: s.default,
        value: r.value,
        source: r.source,
        vendorLocked: s.vendorLocked,
        readonly,
        editable: !s.vendorLocked && !readonly && !req.ctx.viewAs,
        version: r.version,
      });
    }
    for (const f of metadata.featureFlags) {
      const module = f.key.split('.')[0]!;
      if (!(await can(module))) continue;
      const r = this.flag(metadata, client, f);
      entry(module).flags.push({
        key: f.key,
        label: f.label,
        ...(f.description ? { description: f.description } : {}),
        default: f.default,
        value: r.value,
        source: r.source,
        editable: !req.ctx.viewAs,
        version: r.version,
      });
    }
    const labels = new Map(this.metadata.modules.manifests.map((m) => [m.key, m.label]));
    return {
      modules: [...modules.entries()]
        .map(([key, v]) => ({ key, label: labels.get(key) ?? { en: key }, ...v }))
        .sort((a, b) => resolveText(a.label, 'en').localeCompare(resolveText(b.label, 'en'))),
    };
  }

  /** Sets the client's value (or clears it with `value: null` → back to package/default). */
  async update(req: Request, key: string, value: unknown, version: number | undefined) {
    const tenantId = req.ctx.tenantId!;
    if (req.ctx.viewAs) throw new AppError('FORBIDDEN', 'View-as sessions are read-only');
    const { metadata } = await this.metadata.get(tenantId);
    const isFlag = key.startsWith(FLAG);
    const plain = isFlag ? key.slice(FLAG.length) : key;
    const setting = isFlag ? undefined : metadata.settings.find((s) => s.key === plain);
    const flag = isFlag ? metadata.featureFlags.find((f) => f.key === plain) : undefined;
    if (!setting && !flag) throw new AppError('NOT_FOUND', `Unknown setting "${key}"`);
    const module = plain.split('.')[0]!;
    if (!(await req.ctx.can(`setting.${module}`))) {
      throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
    }
    if (setting?.vendorLocked) {
      throw new AppError('FORBIDDEN', 'This setting is managed by your vendor');
    }
    if (setting && metadata.readonly.includes(`settings:${setting.key}`)) {
      throw new AppError('LICENSE_READONLY', 'This setting belongs to a feature that is read-only');
    }
    if (value !== null) {
      const problem = setting
        ? settingValueProblem(setting, value)
        : typeof value === 'boolean'
          ? null
          : 'Must be true or false';
      if (problem) {
        throw new AppError('VALIDATION_FAILED', problem, {
          details: [{ path: 'value', code: 'invalid', message: problem }],
        });
      }
    }
    const existing = (await this.clientValues(tenantId)).get(key);
    await inTransaction(req, this.db, {}, async (ctx) => {
      if (!existing) {
        if (value !== null) await repo.insert(ctx, { key, value });
        return;
      }
      if (version === undefined) {
        throw new AppError('VERSION_CONFLICT', 'Reload the settings and try again', {
          details: [
            { path: 'version', code: 'stale', message: `currentVersion=${existing.version}` },
          ],
        });
      }
      if (value === null) await repo.softDelete(ctx, existing.id, version);
      else await repo.update(ctx, existing.id, version, { value });
    });
    this.cache.delete(tenantId);
    return this.list(req);
  }
}
