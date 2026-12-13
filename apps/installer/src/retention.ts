// Which backups to keep (docs/10 §6; P9-07). Nightly backups: the newest of each of the last 14
// days, 8 ISO weeks and 12 months (days in Asia/Dhaka). Pre-update backups: the newest 3. Manual
// backups are kept until deleted (`nexus backup delete`). The newest backup is never deleted.
import type { EnvFile } from './env-file.js';

export type BackupKind = 'scheduled' | 'pre-update' | 'manual';

export interface RetentionPolicy {
  daily: number;
  weekly: number;
  monthly: number;
  preUpdate: number;
}

export const DEFAULT_RETENTION: RetentionPolicy = {
  daily: 14,
  weekly: 8,
  monthly: 12,
  preUpdate: 3,
};

export const SCHEDULED_LABEL = 'scheduled';

export function kindOf(label: string | null): BackupKind {
  if (label === SCHEDULED_LABEL) return 'scheduled';
  if (label?.startsWith('pre-update')) return 'pre-update';
  return 'manual';
}

/** BACKUP_KEEP_DAILY / _WEEKLY / _MONTHLY / _PRE_UPDATE in .env (0 = none of that kind). */
export function retentionOf(env: EnvFile): RetentionPolicy {
  const n = (key: string, fallback: number) => {
    const v = Number(env.get(key));
    return env.get(key) !== undefined && Number.isInteger(v) && v >= 0 ? v : fallback;
  };
  return {
    daily: n('BACKUP_KEEP_DAILY', DEFAULT_RETENTION.daily),
    weekly: n('BACKUP_KEEP_WEEKLY', DEFAULT_RETENTION.weekly),
    monthly: n('BACKUP_KEEP_MONTHLY', DEFAULT_RETENTION.monthly),
    preUpdate: n('BACKUP_KEEP_PRE_UPDATE', DEFAULT_RETENTION.preUpdate),
  };
}

const dhakaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** ISO week (`2026-W50`) of a calendar date. */
function isoWeek(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - day + 3); // Thursday of that week decides the year
  const year = d.getUTCFullYear();
  const week = Math.floor((d.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 / 7) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

export interface RetentionItem {
  id: string;
  createdAt: string;
  label: string | null;
}

/** The ids to keep; everything else may be deleted. */
export function toKeep(items: readonly RetentionItem[], policy: RetentionPolicy): Set<string> {
  const newestFirst = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const keep = new Set<string>();
  if (newestFirst[0]) keep.add(newestFirst[0].id);
  const scheduled = newestFirst.filter((b) => kindOf(b.label) === 'scheduled');
  const bucketed = (bucket: (ymd: string) => string, count: number) => {
    const seen = new Set<string>();
    for (const b of scheduled) {
      if (seen.size >= count) break;
      const key = bucket(dhakaDate.format(new Date(b.createdAt)));
      if (seen.has(key)) continue;
      seen.add(key);
      keep.add(b.id);
    }
  };
  bucketed((d) => d, policy.daily);
  bucketed(isoWeek, policy.weekly);
  bucketed((d) => d.slice(0, 7), policy.monthly);
  for (const b of newestFirst
    .filter((x) => kindOf(x.label) === 'pre-update')
    .slice(0, policy.preUpdate))
    keep.add(b.id);
  for (const b of newestFirst) if (kindOf(b.label) === 'manual') keep.add(b.id);
  return keep;
}

export const _isoWeek = isoWeek;
