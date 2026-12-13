// The client's module settings as jobs need them (late fees, P5-11): the value the client set
// (unless the vendor locked the setting), else the installed package's value, else the default —
// the same order as erp-api's settings service. Cached for a minute per tenant.
import { type Database, settingValues, withTenant } from '@nexus/db';
import type { MetadataStore } from '@nexus/engine';
import { and, eq, isNull } from 'drizzle-orm';

const CACHE_MS = 60_000;

export function createSettingsReader(
  db: Database,
  metadata: Pick<MetadataStore, 'get'>,
  now: () => number = Date.now,
) {
  const cache = new Map<string, { at: number; values: Record<string, unknown> }>();
  return async (tenantId: string): Promise<Record<string, unknown>> => {
    const hit = cache.get(tenantId);
    if (hit && now() - hit.at < CACHE_MS) return hit.values;
    const { metadata: md } = await metadata.get(tenantId);
    const rows = await withTenant({ db, tenantId }, (tx) =>
      tx
        .select({ key: settingValues.key, value: settingValues.value })
        .from(settingValues)
        .where(and(eq(settingValues.tenantId, tenantId), isNull(settingValues.deletedAt))),
    );
    const client = new Map(rows.map((r) => [r.key, r.value]));
    const values: Record<string, unknown> = {};
    for (const s of md.settings) {
      values[s.key] =
        client.has(s.key) && !s.vendorLocked
          ? client.get(s.key)
          : s.key in md.settingValues
            ? md.settingValues[s.key]
            : s.default;
    }
    cache.set(tenantId, { at: now(), values });
    return values;
  };
}
