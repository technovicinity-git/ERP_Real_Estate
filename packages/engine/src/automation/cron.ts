// Five-field cron (minute hour day-of-month month day-of-week) in Asia/Dhaka (P2-13): `*`,
// numbers, lists, ranges, steps — the syntax `isValidCron` (core-metadata) accepts.
const RANGES: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 6],
];

function fieldMatches(part: string, value: number, [lo, hi]: [number, number]): boolean {
  return part.split(',').some((item) => {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(item);
    if (!m) return false;
    const [, star, from, to, step] = m;
    const start = star === '*' ? lo : Number(from);
    const end = star === '*' ? hi : to !== undefined ? Number(to) : step ? hi : Number(from);
    const every = step ? Number(step) : 1;
    return value >= start && value <= end && (value - start) % every === 0;
  });
}

/** Local time parts in Asia/Dhaka (UTC+6, no DST). */
export function dhakaParts(date: Date) {
  const local = new Date(date.getTime() + 6 * 3_600_000);
  return {
    minute: local.getUTCMinutes(),
    hour: local.getUTCHours(),
    day: local.getUTCDate(),
    month: local.getUTCMonth() + 1,
    weekday: local.getUTCDay(),
    /** `2026-12-04T08:30` — identifies the minute (run idempotency). */
    stamp: local.toISOString().slice(0, 16),
  };
}

export function cronMatches(expr: string, date: Date): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const p = dhakaParts(date);
  const values = [p.minute, p.hour, p.day, p.month, p.weekday];
  return parts.every((part, i) => fieldMatches(part, values[i]!, RANGES[i]!));
}
