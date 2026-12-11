// Real-estate pure rules (P5-01, P5-03, P5-06): status machine, floors, price lists, rate
// specificity, premiums and the exact price total ("Unit price tests" AC), hold length.
import { describe, expect, it } from 'vitest';

import {
  buildingLevels,
  canTransition,
  computePrice,
  floorLabel,
  holdExpiry,
  holdHours,
  listInForce,
  matchRate,
  type PriceRate,
  type PriceRule,
  type PriceUnit,
  ruleApplies,
  settingHours,
  unitCode,
} from '../src/rules.js';

const unit = (over: Partial<PriceUnit> = {}): PriceUnit => ({
  id: 'u1',
  buildingId: 'bA',
  level: 9,
  unitType: 'flat',
  facing: 'south',
  viewNote: 'Lake view',
  corner: true,
  sizeSft: '1450.0000',
  sizeKatha: null,
  ownership: 'developer',
  baseRatePerSft: '0.00',
  basePrice: '0.00',
  parkingIncluded: false,
  parkingPrice: '300000.00',
  utilityCharge: '250000.00',
  otherCharges: '0.00',
  ...over,
});
const rate = (over: Partial<PriceRate>): PriceRate => ({
  id: 'r',
  buildingId: null,
  floorFrom: null,
  floorTo: null,
  unitType: null,
  facing: null,
  ratePerSft: '5000.00',
  ...over,
});
const premium = (over: Partial<PriceRule>): PriceRule => ({
  id: 'p',
  ruleType: 'floor',
  label: 'Floor premium',
  floorFrom: null,
  floorTo: null,
  facing: null,
  unitType: null,
  viewNote: null,
  basis: 'per_sft',
  value: '0',
  ...over,
});
const LIST = { id: 'l1', name: 'Launch 2026', effectiveFrom: '2026-07-01', active: true };

describe('unit status machine', () => {
  it('allows the sales path and both orders of registration and handover', () => {
    expect(canTransition('available', 'held')).toBe(true);
    expect(canTransition('held', 'booked')).toBe(true);
    expect(canTransition('booked', 'sold')).toBe(true);
    expect(canTransition('sold', 'registered')).toBe(true);
    expect(canTransition('sold', 'handed_over')).toBe(true);
    expect(canTransition('registered', 'handed_over')).toBe(true);
    expect(canTransition('handed_over', 'registered')).toBe(true);
  });
  it('refuses skipping or reviving committed units', () => {
    expect(canTransition('held', 'sold')).toBe(false);
    expect(canTransition('held', 'held')).toBe(false);
    expect(canTransition('not_for_sale', 'held')).toBe(false);
    expect(canTransition('blocked', 'booked')).toBe(false);
    expect(canTransition('registered', 'available')).toBe(false);
  });
});

describe('floors', () => {
  it('labels and levels', () => {
    expect([floorLabel(-2), floorLabel(0), floorLabel(7)]).toEqual(['B2', 'G', '7']);
    expect(buildingLevels(5, 2)).toEqual([-2, -1, 0, 1, 2, 3, 4]);
    expect(buildingLevels(1, 0)).toEqual([0]);
    expect(unitCode('A', 5)).toBe('A-5');
    expect(unitCode('P', -1)).toBe('P-B1');
  });
});

describe('price lists', () => {
  it('the latest active list effective on the date is in force', () => {
    const lists = [
      { ...LIST, id: 'a', effectiveFrom: '2026-01-01' },
      { ...LIST, id: 'b', effectiveFrom: '2026-07-01' },
      { ...LIST, id: 'c', effectiveFrom: '2026-12-01', active: false },
      { ...LIST, id: 'd', effectiveFrom: '2027-01-01' },
    ];
    expect(listInForce(lists, '2026-12-06')?.id).toBe('b');
    expect(listInForce(lists, '2026-06-30')?.id).toBe('a');
    expect(listInForce(lists, '2025-12-31')).toBeNull();
  });

  it('the most specific matching rate row wins; ties keep the first', () => {
    const rows = [
      rate({ id: 'all' }),
      rate({ id: 'bA', buildingId: 'bA', ratePerSft: '5200.00' }),
      rate({ id: 'bA-high', buildingId: 'bA', floorFrom: 5, floorTo: 10, ratePerSft: '5500.00' }),
      rate({ id: 'bA-high-2', buildingId: 'bA', floorFrom: 5, ratePerSft: '5600.00' }),
      rate({ id: 'bB', buildingId: 'bB', floorFrom: 5, facing: 'south', ratePerSft: '9999.00' }),
    ];
    expect(matchRate(unit(), rows)?.id).toBe('bA-high');
    expect(matchRate(unit({ level: 2 }), rows)?.id).toBe('bA');
    expect(matchRate(unit({ buildingId: 'bC' }), rows)?.id).toBe('all');
    expect(matchRate(unit({ level: null }), rows)?.id).toBe('bA');
    expect(matchRate(unit(), [])).toBeNull();
  });

  it('premium rules apply only when every condition matches', () => {
    expect(ruleApplies(unit(), premium({ floorFrom: 6, floorTo: 10 }))).toBe(true);
    expect(ruleApplies(unit({ level: 4 }), premium({ floorFrom: 6 }))).toBe(false);
    expect(ruleApplies(unit(), premium({}))).toBe(false); // floor rule without floors
    expect(ruleApplies(unit({ corner: false }), premium({ ruleType: 'corner' }))).toBe(false);
    expect(ruleApplies(unit(), premium({ ruleType: 'facing', facing: 'north' }))).toBe(false);
    expect(ruleApplies(unit(), premium({ ruleType: 'view', viewNote: 'lake' }))).toBe(true);
    expect(ruleApplies(unit(), premium({ ruleType: 'unit_type', unitType: 'shop' }))).toBe(false);
  });
});

describe('unit price (exact)', () => {
  it('rate × area + floor, corner and facing premiums + parking + utility', () => {
    const p = computePrice(
      unit(),
      LIST,
      [
        rate({}),
        rate({ id: 'hi', buildingId: 'bA', floorFrom: 5, floorTo: 10, ratePerSft: '5500.00' }),
      ],
      [
        premium({ id: 'f', floorFrom: 6, floorTo: 10, value: '100' }),
        premium({ id: 'c', ruleType: 'corner', label: 'Corner', basis: 'percent', value: '2' }),
        premium({
          id: 's',
          ruleType: 'facing',
          label: 'South',
          facing: 'south',
          basis: 'fixed',
          value: '100000',
        }),
      ],
    );
    expect(p).toMatchObject({
      rateSource: 'price_list',
      ratePerSft: '5500.00',
      area: '1450.0000',
      base: '7975000.00',
      premiumTotal: '404500.00',
      parking: '300000.00',
      utility: '250000.00',
      total: '8929500.00',
    });
    expect(p.premiums.map((x) => x.amount)).toEqual(['145000.00', '159500.00', '100000.00']);
  });

  it('rounds each line half-up to paisa and the total is their sum', () => {
    const p = computePrice(
      unit({ sizeSft: '1234.5678', parkingPrice: '0.00', utilityCharge: '0.00' }),
      LIST,
      [rate({ ratePerSft: '4321.99' })],
      [premium({ ruleType: 'corner', basis: 'percent', value: '1.5' })],
    );
    // 1234.5678 × 4321.99 = 5,335,789.685922 → 5335789.69; 1.5% = 80036.84535 → 80036.85
    expect(p.base).toBe('5335789.69');
    expect(p.premiums[0]!.amount).toBe('80036.85');
    expect(p.total).toBe('5415826.54');
  });

  it('without a list: the unit’s own rate, or its base price when no rate is set', () => {
    const own = computePrice(
      unit({ baseRatePerSft: '6000.00' }),
      null,
      [rate({})],
      [premium({ floorFrom: 1, value: '50' })],
    );
    expect(own).toMatchObject({
      rateSource: 'unit',
      base: '8700000.00',
      premiumTotal: '0.00',
      total: '9250000.00',
    });
    const fixed = computePrice(
      unit({ basePrice: '5000000.00', parkingIncluded: true }),
      null,
      [],
      [],
    );
    expect(fixed).toMatchObject({ base: '5000000.00', parking: '0.00', total: '5250000.00' });
  });

  it('a list without a matching row falls back to the unit rate; plots use katha', () => {
    const p = computePrice(
      unit({
        unitType: 'plot',
        sizeSft: null,
        sizeKatha: '3.5000',
        baseRatePerSft: '2500000.00',
        parkingPrice: '0',
        utilityCharge: '0',
      }),
      LIST,
      [rate({ unitType: 'flat' })],
      [],
    );
    expect(p).toMatchObject({
      rateSource: 'unit',
      area: '3.5000',
      base: '8750000.00',
      total: '8750000.00',
    });
  });
});

describe('holds', () => {
  it('length: asked, else default, never above the maximum or below 1 hour', () => {
    expect(holdHours(undefined, 48, 168)).toBe(48);
    expect(holdHours(24, 48, 168)).toBe(24);
    expect(holdHours(500, 48, 168)).toBe(168);
    expect(holdHours(0, 48, 168)).toBe(1);
    expect(holdExpiry(new Date('2026-12-06T00:00:00Z'), 48).toISOString()).toBe(
      '2026-12-08T00:00:00.000Z',
    );
  });
  it('setting values', () => {
    expect(settingHours(24, 48)).toBe(24);
    expect(settingHours('72', 48)).toBe(72);
    expect(settingHours(null, 48)).toBe(48);
    expect(settingHours(0, 48)).toBe(48);
  });
});
