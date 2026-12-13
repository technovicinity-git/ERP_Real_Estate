// Fleet monitoring and alert rules (docs/04 §6, P3-14). Rules run every few minutes (server.ts)
// and on demand; each rule keeps at most ONE open alert per instance (partial unique index) and
// resolves it by itself when the condition clears (resolved_by stays null = the system):
//   - heartbeat_missing       no heartbeat for 48 h            → warning
//   - heartbeat_missing_long  no heartbeat for 7 days          → critical ("contact the client")
//   - version_drift           > 2 minor versions behind the latest stable release → info
//   - disk_low                disk free < 10 % in the last heartbeat → critical
//   - backup_failed           the agent reported a failed backup → critical
//   - over_user_limit         opened by the license server; resolved here once back under
// License anomalies (duplicate fingerprint, mismatch, replay, bad signature) are opened by the
// license server (P3-04) and resolved by staff.
import type { Alert, FleetInstance, MonitoringOverview } from '@nexus/control-contracts';
import type { LicensePayload } from '@nexus/licensing';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import type { ControlDb } from '../db/client.js';
import {
  clients,
  heartbeats,
  instances,
  licenseAlerts,
  licenses,
  monitoringRuns,
} from '../db/schema.js';
import { alertView } from '../licensing/service.js';
import type { ReleaseService } from '../releases/service.js';

const HOUR = 3_600_000;
export const MISSING_AFTER_HOURS = 48;
export const LOST_AFTER_DAYS = 7;
export const MAX_MINOR_DRIFT = 2;
export const DISK_FREE_MIN_PCT = 10;

type RuleKind =
  | 'heartbeat_missing'
  | 'heartbeat_missing_long'
  | 'version_drift'
  | 'disk_low'
  | 'backup_failed'
  | 'over_user_limit';
const RULES: readonly RuleKind[] = [
  'heartbeat_missing',
  'heartbeat_missing_long',
  'version_drift',
  'disk_low',
  'backup_failed',
  'over_user_limit',
];
const SEVERITY: Record<RuleKind, Alert['severity']> = {
  heartbeat_missing: 'warning',
  heartbeat_missing_long: 'critical',
  version_drift: 'info',
  disk_low: 'critical',
  backup_failed: 'critical',
  over_user_limit: 'warning',
};

/** Minor versions `version` is behind `latest` (same major only; another major = null). */
export function minorsBehind(version: string | null, latest: string | null): number | null {
  if (!version || !latest) return null;
  const [ma, mi] = version.split('.').map(Number);
  const [lma, lmi] = latest.split('.').map(Number);
  if (ma !== lma || mi === undefined || lmi === undefined) return null;
  return Math.max(0, lmi - mi);
}

interface InstanceFacts {
  id: string;
  name: string;
  clientId: string;
  clientName: string;
  env: string;
  status: string;
  channel: string;
  runtimeVersion: string | null;
  packageVersion: number | null;
  lastHeartbeatAt: Date | null;
  /** Activation time of the live license (heartbeats are expected from then on). */
  activatedAt: Date | null;
  intervalHours: number | null;
  userLimit: number | null;
  beat: typeof heartbeats.$inferSelect | null;
}

export class MonitoringService {
  constructor(
    private readonly db: ControlDb,
    private readonly releases: ReleaseService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async facts(): Promise<InstanceFacts[]> {
    const rows = await this.db
      .select({ i: instances, clientName: clients.name })
      .from(instances)
      .innerJoin(clients, eq(clients.id, instances.clientId))
      .where(and(isNull(instances.deletedAt), sql`${instances.status} <> 'retired'`));
    if (!rows.length) return [];
    const ids = rows.map((r) => r.i.id);
    const lic = await this.db
      .select()
      .from(licenses)
      .where(and(inArray(licenses.instanceId, ids), eq(licenses.status, 'active')))
      .orderBy(desc(licenses.issuedAt));
    const beats = await this.db
      .selectDistinctOn([heartbeats.instanceId])
      .from(heartbeats)
      .where(inArray(heartbeats.instanceId, ids))
      .orderBy(heartbeats.instanceId, desc(heartbeats.at));
    return rows.map(({ i, clientName }) => {
      const l = lic.find((x) => x.instanceId === i.id);
      const payload = l?.payload as unknown as LicensePayload | undefined;
      return {
        id: i.id,
        name: i.name,
        clientId: i.clientId,
        clientName,
        env: i.env,
        status: i.status,
        channel: i.channel,
        runtimeVersion: i.runtimeVersion,
        packageVersion: i.packageVersion,
        lastHeartbeatAt: i.lastHeartbeatAt,
        activatedAt: l?.activatedAt ?? null,
        intervalHours: payload?.heartbeat.intervalHours ?? null,
        userLimit: payload?.limits.namedUsers ?? null,
        beat: beats.find((b) => b.instanceId === i.id) ?? null,
      };
    });
  }

  /** Which rules hold for an instance right now (kind → details). */
  private violations(
    f: InstanceFacts,
    latest: string | null,
  ): Map<RuleKind, Record<string, unknown>> {
    const out = new Map<RuleKind, Record<string, unknown>>();
    const now = this.now().getTime();
    // Heartbeats are expected only from an activated license on.
    const since = f.lastHeartbeatAt ?? f.activatedAt;
    if (f.activatedAt && since) {
      const hours = Math.floor((now - since.getTime()) / HOUR);
      const details = { lastHeartbeatAt: f.lastHeartbeatAt?.toISOString() ?? null, hours };
      if (hours >= MISSING_AFTER_HOURS) out.set('heartbeat_missing', details);
      if (hours >= LOST_AFTER_DAYS * 24) out.set('heartbeat_missing_long', details);
    }
    const behind = minorsBehind(f.runtimeVersion, latest);
    if (behind !== null && behind > MAX_MINOR_DRIFT) {
      out.set('version_drift', { version: f.runtimeVersion, latest, behind });
    }
    const b = f.beat;
    if (b?.diskFreeMb != null && b.diskTotalMb) {
      const pct = (b.diskFreeMb / b.diskTotalMb) * 100;
      if (pct < DISK_FREE_MIN_PCT)
        out.set('disk_low', { freeMb: b.diskFreeMb, totalMb: b.diskTotalMb, pct: Math.round(pct) });
    }
    if (b?.backupOk === false) out.set('backup_failed', { at: b.backupAt?.toISOString() ?? null });
    if (b && f.userLimit !== null && b.namedUsers > f.userLimit) {
      out.set('over_user_limit', { namedUsers: b.namedUsers, limit: f.userLimit });
    }
    return out;
  }

  /** Runs every rule: opens new alerts, resolves those whose condition cleared. */
  async evaluate(): Promise<{ opened: number; resolved: number; evaluatedAt: string }> {
    const facts = await this.facts();
    const latest = await this.releases.latestStable();
    const at = this.now();
    return this.db.transaction(async (tx) => {
      const open = await tx
        .select()
        .from(licenseAlerts)
        .where(and(isNull(licenseAlerts.resolvedAt), inArray(licenseAlerts.kind, [...RULES])));
      let opened = 0;
      let resolved = 0;
      const known = new Set(facts.map((f) => f.id));
      for (const f of facts) {
        const now = this.violations(f, latest);
        for (const [kind, details] of now) {
          if (open.some((a) => a.instanceId === f.id && a.kind === kind)) continue;
          const rows = await tx
            .insert(licenseAlerts)
            .values({ instanceId: f.id, kind, severity: SEVERITY[kind], details, createdAt: at })
            .onConflictDoNothing()
            .returning({ id: licenseAlerts.id });
          opened += rows.length;
        }
        for (const a of open.filter((x) => x.instanceId === f.id && !now.has(x.kind as RuleKind))) {
          await tx.update(licenseAlerts).set({ resolvedAt: at }).where(eq(licenseAlerts.id, a.id));
          resolved++;
        }
      }
      // Retired or deleted instances: their rule alerts no longer apply.
      for (const a of open.filter((x) => x.instanceId && !known.has(x.instanceId))) {
        await tx.update(licenseAlerts).set({ resolvedAt: at }).where(eq(licenseAlerts.id, a.id));
        resolved++;
      }
      await tx.insert(monitoringRuns).values({ at, opened, resolved });
      return { opened, resolved, evaluatedAt: at.toISOString() };
    });
  }

  async overview(): Promise<MonitoringOverview> {
    const [facts, latest, openRows, [run]] = await Promise.all([
      this.facts(),
      this.releases.latestStable(),
      this.db
        .select()
        .from(licenseAlerts)
        .where(isNull(licenseAlerts.resolvedAt))
        .orderBy(desc(licenseAlerts.createdAt))
        .limit(500),
      this.db.select().from(monitoringRuns).orderBy(desc(monitoringRuns.at)).limit(1),
    ]);
    const now = this.now().getTime();
    const instancesOut: FleetInstance[] = facts.map((f) => {
      const since = f.lastHeartbeatAt?.getTime();
      const hours = since === undefined ? null : (now - since) / HOUR;
      const heartbeat: FleetInstance['heartbeat'] =
        hours === null
          ? 'never'
          : hours >= LOST_AFTER_DAYS * 24
            ? 'lost'
            : hours >= MISSING_AFTER_HOURS
              ? 'missing'
              : hours > (f.intervalHours ?? 24) * 1.5
                ? 'late'
                : 'ok';
      const b = f.beat;
      return {
        id: f.id,
        name: f.name,
        clientId: f.clientId,
        clientName: f.clientName,
        env: f.env,
        status: f.status,
        channel: f.channel,
        runtimeVersion: f.runtimeVersion,
        packageVersion: f.packageVersion,
        lastHeartbeatAt: f.lastHeartbeatAt?.toISOString() ?? null,
        heartbeat,
        namedUsers: b?.namedUsers ?? null,
        userLimit: f.userLimit,
        diskFreePct:
          b?.diskFreeMb != null && b.diskTotalMb
            ? Math.round((b.diskFreeMb / b.diskTotalMb) * 1000) / 10
            : null,
        dbSizeMb: b?.dbSizeMb ?? null,
        errors24h: b?.errors24h ?? null,
        backupOk: b?.backupOk ?? null,
        versionsBehind: minorsBehind(f.runtimeVersion, latest),
        openAlerts: openRows.filter((a) => a.instanceId === f.id).length,
      };
    });
    const alerts = openRows.map(alertView);
    return {
      latestStable: latest,
      counts: {
        instances: instancesOut.length,
        healthy: instancesOut.filter((i) => i.heartbeat === 'ok' && i.openAlerts === 0).length,
        heartbeatMissing: instancesOut.filter(
          (i) => i.heartbeat === 'missing' || i.heartbeat === 'lost',
        ).length,
        outdated: instancesOut.filter((i) => (i.versionsBehind ?? 0) > MAX_MINOR_DRIFT).length,
        openAlerts: alerts.length,
        critical: alerts.filter((a) => a.severity === 'critical').length,
      },
      instances: instancesOut,
      alerts,
      evaluatedAt: run?.at.toISOString() ?? null,
    };
  }
}
