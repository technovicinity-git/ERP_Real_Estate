// Pure replacement settlement and lottery rules (group-housing §9, §10).
import { describe, expect, it } from 'vitest';

import {
  addMonths,
  drawPool,
  newSeed,
  poolTickets,
  refundSchedule,
  seededShuffle,
  seedHash,
  seedMatches,
  settlementOf,
  shareOf,
} from '../src/alloc-rules.js';

const pool = {
  type: '3B',
  sizeSft: '1250',
  tickets: poolTickets([
    { rosterId: 'r2', memberNo: 'M-0002', name: 'B', units: 1 },
    { rosterId: 'r1', memberNo: 'M-0001', name: 'A', units: 2 },
    { rosterId: 'r3', memberNo: 'M-0003', name: 'C', units: 1 },
  ]),
  units: ['B-1', 'B-2', 'B-3', 'B-4'].map((code) => ({ id: code, code, floor: null })),
};

describe('lottery', () => {
  it('tickets: one per entitled apartment, members by member number', () => {
    expect(pool.tickets.map((t) => t.rosterId)).toEqual(['r1', 'r1', 'r2', 'r3']);
  });

  it('same seed → same result; another seed → (almost surely) another', () => {
    const seed = 'a'.repeat(64);
    const one = drawPool(seed, pool);
    expect(drawPool(seed, pool)).toEqual(one);
    expect(new Set(one.map((r) => r.unit.id)).size).toBe(4);
    const many = new Set(
      Array.from({ length: 20 }, () =>
        JSON.stringify(drawPool(newSeed(), pool).map((r) => r.rosterId)),
      ),
    );
    expect(many.size).toBeGreaterThan(1);
  });

  it('the shuffle is a permutation and spreads positions evenly', () => {
    const items = [0, 1, 2, 3];
    const firsts = [0, 0, 0, 0];
    for (let i = 0; i < 400; i++) {
      const out = seededShuffle(`seed-${i}`, 'p', items);
      expect([...out].sort()).toEqual(items);
      firsts[out[0]!]! += 1;
    }
    for (const n of firsts) expect(n).toBeGreaterThan(60);
  });

  it('commitment: the hash matches only the committed seed', () => {
    const seed = newSeed();
    expect(seed).toMatch(/^[0-9a-f]{64}$/);
    expect(seedMatches(seed, seedHash(seed))).toBe(true);
    expect(seedMatches(`${seed.slice(0, -1)}x`, seedHash(seed))).toBe(false);
  });

  it('a pool must have one apartment per ticket', () => {
    expect(() => drawPool('s', { ...pool, units: pool.units.slice(1) })).toThrow(RangeError);
  });
});

describe('settlement', () => {
  it('forfeiture % (or fixed) and the fee never exceed what was paid in', () => {
    expect(
      settlementOf({
        paidIn: '840000',
        forfeiturePct: '10',
        forfeitureFixed: null,
        adminFee: '10000',
        direct: false,
      }),
    ).toEqual({
      paidIn: '840000.00',
      forfeiture: '84000.00',
      adminFee: '10000.00',
      refundOwed: '746000.00',
      directPayment: '0.00',
    });
    expect(
      settlementOf({
        paidIn: '5000',
        forfeiturePct: '10',
        forfeitureFixed: '4000',
        adminFee: '3000',
        direct: false,
      }),
    ).toMatchObject({
      forfeiture: '4000.00',
      adminFee: '1000.00',
      refundOwed: '0.00',
    });
    expect(
      settlementOf({
        paidIn: '840000',
        forfeiturePct: '10',
        forfeitureFixed: null,
        adminFee: '10000',
        direct: true,
      }),
    ).toMatchObject({
      refundOwed: '0.00',
      directPayment: '746000.00',
    });
  });

  it('a partial replacement takes its units’ share to the paisa', () => {
    expect(shareOf('1000.00', 2, 2)).toBe('1000.00');
    expect(shareOf('1000.00', 1, 3)).toBe('333.33');
  });

  it('refund schedule: equal monthly parts, the last takes the rest', () => {
    expect(refundSchedule('1000.00', 3, '2027-01-31')).toEqual([
      { seq: 1, dueOn: '2027-01-31', amount: '333.33' },
      { seq: 2, dueOn: '2027-02-28', amount: '333.33' },
      { seq: 3, dueOn: '2027-03-31', amount: '333.34' },
    ]);
    expect(refundSchedule('0', 2, '2027-01-01')).toEqual([]);
    expect(addMonths('2027-11-30', 3)).toBe('2028-02-29');
  });
});
