// Availability grid model (P5-04): filters, legend counts that ignore the status toggles, the
// floor × column layout (top floor first, empty floors kept, clashes listed), keyboard moves.
import type { AvailabilityResponse, AvailabilityUnit } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';

import {
  activeFilterCount,
  availableByBuilding,
  buildingGrid,
  facingKey,
  matches,
  moveFocus,
  NO_FILTERS,
  statusCounts,
  statusKey,
  statusTone,
} from '../src/features/real-estate/availability-model';

const id = (n: number) => `0190f5a2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const B = id(1);
const floors = [0, 1, 2].map((level) => ({ id: id(10 + level), level, label: String(level) }));
const unit = (n: number, over: Partial<AvailabilityUnit>): AvailabilityUnit => ({
  id: id(100 + n),
  code: `U-${n}`,
  buildingId: B,
  floorId: floors[1]!.id,
  level: 1,
  position: 'A',
  unitType: 'flat',
  sizeSft: '1450.0000',
  sizeKatha: null,
  bedrooms: 3,
  facing: 'south',
  view: null,
  corner: false,
  ownership: 'developer',
  status: 'available',
  total: '7900000.00',
  version: 1,
  hold: null,
  blockReason: null,
  ...over,
});
const units = [
  unit(1, {}),
  unit(2, { position: 'B', facing: 'north', status: 'sold', sizeSft: '1250.0000' }),
  unit(3, { floorId: floors[2]!.id, level: 2, position: 'B', total: '9000000.00' }),
  unit(4, { floorId: null, position: null, unitType: 'parking', sizeSft: null, facing: null }),
  unit(5, { code: 'dup', position: 'A' }), // same slot as U-1
];
const data: AvailabilityResponse = {
  project: {
    id: id(2),
    code: 'LV',
    name: 'Lake View',
    nameBn: null,
    projectType: 'apartment',
    status: 'launched',
  },
  buildings: [{ id: B, code: 'A', name: 'Tower A', floors }],
  units,
  holdHours: 48,
  holdMaxHours: 168,
  updatedAt: '2026-12-06T00:00:00.000Z',
};

describe('filters', () => {
  it('match type, facing, size range, price and status', () => {
    expect(matches(units[0]!, NO_FILTERS)).toBe(true);
    expect(matches(units[0]!, { ...NO_FILTERS, facing: 'north' })).toBe(false);
    expect(matches(units[0]!, { ...NO_FILTERS, minSft: '1300', maxSft: '1500' })).toBe(true);
    expect(matches(units[1]!, { ...NO_FILTERS, minSft: '1300' })).toBe(false);
    expect(matches(units[3]!, { ...NO_FILTERS, minSft: '1' })).toBe(false); // no size
    expect(matches(units[2]!, { ...NO_FILTERS, maxPrice: '8000000' })).toBe(false);
    expect(matches(units[0]!, { ...NO_FILTERS, maxPrice: 'abc' })).toBe(true); // ignored
    expect(matches(units[1]!, { ...NO_FILTERS, statuses: ['available'] })).toBe(false);
    expect(matches(units[3]!, { ...NO_FILTERS, unitType: 'flat' })).toBe(false);
    expect(activeFilterCount(NO_FILTERS)).toBe(0);
    expect(
      activeFilterCount({
        ...NO_FILTERS,
        minSft: '1',
        maxSft: '2',
        statuses: ['held'],
        facing: 'east',
      }),
    ).toBe(3);
  });

  it('legend counts follow every filter but the status toggles', () => {
    const counts = statusCounts(units, { ...NO_FILTERS, facing: 'south', statuses: ['sold'] });
    expect(counts.available).toBe(3);
    expect(counts.sold).toBe(0);
    expect(availableByBuilding(data, { ...NO_FILTERS, facing: 'south' })).toEqual({ [B]: 3 });
  });
});

describe('layout', () => {
  it('top floor first, empty floors kept, loose and clashing units listed', () => {
    const g = buildingGrid(data, B);
    expect(g.columns).toEqual(['A', 'B']);
    expect(g.floors.map((f) => f.level)).toEqual([2, 1, 0]);
    expect(g.floors[0]!.cells.map((c) => c?.code ?? null)).toEqual([null, 'U-3']);
    expect(g.floors[1]!.cells.map((c) => c?.code ?? null)).toEqual(['dup', 'U-2']);
    expect(g.floors[2]!.cells).toEqual([null, null]);
    expect(g.loose.map((u) => u.code).sort()).toEqual(['U-1', 'U-4']);
    expect(buildingGrid(data, id(999))).toEqual({ columns: [], floors: [], loose: [] });
  });

  it('columns sort naturally', () => {
    const many = { ...data, units: ['10', '2', '1'].map((p, i) => unit(20 + i, { position: p })) };
    expect(buildingGrid(many, B).columns).toEqual(['1', '2', '10']);
  });
});

describe('keyboard', () => {
  const size = { rows: 10, cols: 4 };
  it('arrows, Home/End and PageUp/PageDown stay inside the grid', () => {
    expect(moveFocus('ArrowDown', { row: 0, col: 0 }, size)).toEqual({ row: 1, col: 0 });
    expect(moveFocus('ArrowUp', { row: 0, col: 0 }, size)).toEqual({ row: 0, col: 0 });
    expect(moveFocus('ArrowRight', { row: 0, col: 3 }, size)).toEqual({ row: 0, col: 3 });
    expect(moveFocus('ArrowLeft', { row: 0, col: 3 }, size)).toEqual({ row: 0, col: 2 });
    expect(moveFocus('Home', { row: 4, col: 2 }, size)).toEqual({ row: 4, col: 0 });
    expect(moveFocus('End', { row: 4, col: 2 }, size)).toEqual({ row: 4, col: 3 });
    expect(moveFocus('PageDown', { row: 7, col: 1 }, size)).toEqual({ row: 9, col: 1 });
    expect(moveFocus('PageUp', { row: 7, col: 1 }, size)).toEqual({ row: 2, col: 1 });
    expect(moveFocus('a', { row: 0, col: 0 }, size)).toBeNull();
  });
});

describe('labels', () => {
  it('key segments and tones', () => {
    expect(statusKey('not_for_sale')).toBe('notForSale');
    expect(statusTone('handed_over')).toBe('handed-over');
    expect(facingKey('south_west')).toBe('southWest');
    expect(facingKey('up')).toBeNull();
  });
});
