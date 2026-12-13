// Pure rules of replacement settlements and the lottery (group-housing §9, §10), no I/O.
//
// Settlement: the outgoing member's paid-in money for the units handed over, less forfeiture
// (fixed, else % of paid-in) and the admin fee, is the refund owed; the incoming member pays the
// paid-in back plus the dues moved to them. Shares of a partial replacement are rounded to the
// paisa (a full replacement moves exact amounts).
//
// Lottery (commit-reveal): a 32-byte random seed is committed by publishing its SHA-256; each pool's
// tickets (one per entitled apartment, members ordered by member number) are shuffled with a
// Fisher–Yates shuffle whose random numbers come from HMAC-SHA256(seed, "<pool>:<i>:<k>") with
// rejection sampling (no modulo bias), and ticket n takes the n-th apartment of the pool by code.
// Anyone with the revealed seed re-runs it to the same result.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { Decimal } from '@nexus/contracts';

const D = (v: string | Decimal) => new Decimal(v);
const m2 = (v: string | Decimal) => D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

export const LOTTERY_ALGORITHM =
  'gh-lottery-v1: SHA-256 commitment; per pool Fisher–Yates with HMAC-SHA256(seed, "pool:i:k") uint32, rejection sampling; ticket n → n-th apartment by code';

/** A new secret seed (64 hex characters) from the platform CSPRNG. */
export const newSeed = () => randomBytes(32).toString('hex');

/** The published commitment of a seed. */
export const seedHash = (seed: string) => createHash('sha256').update(seed, 'utf8').digest('hex');

/** Does the revealed seed match the published hash (constant time)? */
export function seedMatches(seed: string, hash: string) {
  const a = Buffer.from(seedHash(seed), 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Uniform integer in [0, n) from the seed (deterministic). */
function randomBelow(seed: string, pool: string, i: number, n: number) {
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  for (let k = 0; ; k++) {
    const v = createHmac('sha256', seed).update(`${pool}:${i}:${k}`).digest().readUInt32BE(0);
    if (v < limit) return v % n;
  }
}

/** Fisher–Yates shuffle driven by the seed: same seed, pool and input → same order. */
export function seededShuffle<T>(seed: string, pool: string, items: readonly T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomBelow(seed, pool, i, i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export interface PoolTicket {
  rosterId: string;
  memberNo: string;
  name: string;
}
export interface PoolUnit {
  id: string;
  code: string;
  floor: string | null;
}
export interface Pool {
  type: string;
  sizeSft: string | null;
  tickets: PoolTicket[];
  units: PoolUnit[];
}

/** One pool's result: the shuffled tickets take the apartments in code order. */
export function drawPool(seed: string, pool: Pool) {
  if (pool.tickets.length !== pool.units.length)
    throw new RangeError(
      `Pool ${pool.type}: ${pool.tickets.length} tickets for ${pool.units.length} apartments`,
    );
  const order = seededShuffle(seed, pool.type, pool.tickets);
  return order.map((t, i) => ({ pool: pool.type, ticket: i + 1, ...t, unit: pool.units[i]! }));
}

/** Tickets of a pool: one per entitled apartment, members by member number. */
export function poolTickets(members: readonly (PoolTicket & { units: number })[]): PoolTicket[] {
  return [...members]
    .sort((a, b) => a.memberNo.localeCompare(b.memberNo))
    .flatMap((m) =>
      Array.from({ length: m.units }, () => ({
        rosterId: m.rosterId,
        memberNo: m.memberNo,
        name: m.name,
      })),
    );
}

/** The units' share of an amount: exact for a full replacement, else to the paisa. */
export const shareOf = (amount: string, units: number, of: number) =>
  units >= of ? m2(amount) : m2(D(amount).times(units).dividedBy(of));

export interface SettlementInput {
  paidIn: string;
  forfeiturePct: string;
  forfeitureFixed: string | null;
  adminFee: string;
  direct: boolean;
}

/** Forfeiture and fee never exceed what was paid in; the rest is the refund owed. */
export function settlementOf(input: SettlementInput) {
  const paid = D(input.paidIn);
  const wanted =
    input.forfeitureFixed !== null
      ? D(input.forfeitureFixed)
      : paid.times(input.forfeiturePct).dividedBy(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const forfeiture = Decimal.min(wanted, paid);
  const fee = Decimal.min(D(input.adminFee), paid.minus(forfeiture));
  const refund = paid.minus(forfeiture).minus(fee);
  return {
    paidIn: m2(paid),
    forfeiture: m2(forfeiture),
    adminFee: m2(fee),
    refundOwed: m2(input.direct ? D('0') : refund),
    directPayment: m2(input.direct ? refund : D('0')),
  };
}

/** `count` refunds a month apart from `start`, equal to the paisa, the last takes the rest. */
export function refundSchedule(total: string, count: number, start: string) {
  const t = D(total);
  if (t.lte(0)) return [];
  const each = t.dividedBy(count).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  return Array.from({ length: count }, (_, i) => ({
    seq: i + 1,
    dueOn: addMonths(start, i),
    amount: m2(i === count - 1 ? t.minus(each.times(count - 1)) : each),
  }));
}

/** A business date `months` later (day clamped to the month's last day). */
export function addMonths(date: string, months: number) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const k = y * 12 + (m - 1) + months;
  const year = Math.floor(k / 12);
  const month = (k % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
