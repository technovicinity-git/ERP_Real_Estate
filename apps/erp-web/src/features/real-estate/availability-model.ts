// Pure model of the availability grid (docs/wireframes/re-availability-grid.md §2, §5): which
// units match the filters, legend counts (they follow every filter except the status toggles),
// and the floor × column layout of one building. Kept free of React for unit tests.
import type { AvailabilityResponse, AvailabilityUnit, Facing, UnitStatus } from '@nexus/contracts';
import { Decimal, UNIT_STATUSES } from '@nexus/contracts';
import type { Translate } from '@nexus/i18n';

export interface GridFilters {
  unitType: string;
  facing: string;
  minSft: string;
  maxSft: string;
  /** Highest total price in taka (whole or decimal); empty = no limit. */
  maxPrice: string;
  /** Status toggles from the legend; empty = every status. */
  statuses: readonly UnitStatus[];
}

export const NO_FILTERS: GridFilters = {
  unitType: '',
  facing: '',
  minSft: '',
  maxSft: '',
  maxPrice: '',
  statuses: [],
};

const NUM = /^\d{1,14}(\.\d{1,4})?$/;
const num = (v: string): Decimal | null => (NUM.test(v.trim()) ? new Decimal(v.trim()) : null);

/** How many filters are set (the phone's "Filters (2)" button). */
export function activeFilterCount(f: GridFilters): number {
  return (
    [f.unitType, f.facing, f.minSft || f.maxSft, f.maxPrice].filter((v) => v !== '').length +
    (f.statuses.length ? 1 : 0)
  );
}

/** Every filter but the status toggles. */
export function matchesAttributes(u: AvailabilityUnit, f: GridFilters): boolean {
  if (f.unitType && u.unitType !== f.unitType) return false;
  if (f.facing && u.facing !== f.facing) return false;
  const min = num(f.minSft);
  const max = num(f.maxSft);
  if (min || max) {
    if (!u.sizeSft) return false;
    const size = new Decimal(u.sizeSft);
    if (min && size.lessThan(min)) return false;
    if (max && size.greaterThan(max)) return false;
  }
  const price = num(f.maxPrice);
  if (price && new Decimal(u.total).greaterThan(price)) return false;
  return true;
}

export function matches(u: AvailabilityUnit, f: GridFilters): boolean {
  return (!f.statuses.length || f.statuses.includes(u.status)) && matchesAttributes(u, f);
}

/** Legend counts: units per status among those passing the other filters. */
export function statusCounts(
  units: readonly AvailabilityUnit[],
  f: GridFilters,
): Record<UnitStatus, number> {
  const out = Object.fromEntries(UNIT_STATUSES.map((s) => [s, 0])) as Record<UnitStatus, number>;
  for (const u of units) if (matchesAttributes(u, f)) out[u.status] += 1;
  return out;
}

export interface GridFloor {
  id: string;
  level: number;
  label: string;
  /** One slot per column; null where the floor has no unit in that column. */
  cells: (AvailabilityUnit | null)[];
}

export interface BuildingGrid {
  columns: string[];
  /** Top floor first (as a building is drawn). */
  floors: GridFloor[];
  /** Units of the building without a floor or column (listed under the grid). */
  loose: AvailabilityUnit[];
}

const byPosition = (a: string, b: string) =>
  a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });

/** Floor × column layout of one building. Floors without units are kept (the building's shape). */
export function buildingGrid(data: AvailabilityResponse, buildingId: string): BuildingGrid {
  const building = data.buildings.find((b) => b.id === buildingId);
  const units = data.units.filter((u) => u.buildingId === buildingId);
  const columns = [...new Set(units.flatMap((u) => (u.position ? [u.position] : [])))].sort(
    byPosition,
  );
  const placed = new Map<string, AvailabilityUnit>();
  const loose: AvailabilityUnit[] = [];
  for (const u of units) {
    if (!u.floorId || !u.position) loose.push(u);
    else placed.set(`${u.floorId}|${u.position}`, u);
  }
  const floors = [...(building?.floors ?? [])]
    .sort((a, b) => b.level - a.level)
    .map((f) => ({
      id: f.id,
      level: f.level,
      label: f.label,
      cells: columns.map((c) => placed.get(`${f.id}|${c}`) ?? null),
    }));
  // Two units in one slot can't both be drawn: the second goes to the list.
  const drawn = new Set(floors.flatMap((f) => f.cells.flatMap((c) => (c ? [c.id] : []))));
  for (const u of units) if (u.floorId && u.position && !drawn.has(u.id)) loose.push(u);
  return { columns, floors, loose };
}

/** Available units per building (the tab counts). */
export function availableByBuilding(
  data: AvailabilityResponse,
  f: GridFilters,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const b of data.buildings) out[b.id] = 0;
  for (const u of data.units)
    if (u.status === 'available' && matchesAttributes(u, f))
      out[u.buildingId ?? ''] = (out[u.buildingId ?? ''] ?? 0) + 1;
  return out;
}

/** Moves the focus in the grid (arrow keys, Home/End, PageUp/PageDown = 5 floors). */
export function moveFocus(
  key: string,
  at: { row: number; col: number },
  size: { rows: number; cols: number },
): { row: number; col: number } | null {
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max - 1, v));
  switch (key) {
    case 'ArrowUp':
      return { row: clamp(at.row - 1, size.rows), col: at.col };
    case 'ArrowDown':
      return { row: clamp(at.row + 1, size.rows), col: at.col };
    case 'ArrowLeft':
      return { row: at.row, col: clamp(at.col - 1, size.cols) };
    case 'ArrowRight':
      return { row: at.row, col: clamp(at.col + 1, size.cols) };
    case 'Home':
      return { row: at.row, col: 0 };
    case 'End':
      return { row: at.row, col: size.cols - 1 };
    case 'PageUp':
      return { row: clamp(at.row - 5, size.rows), col: at.col };
    case 'PageDown':
      return { row: clamp(at.row + 5, size.rows), col: at.col };
    default:
      return null;
  }
}

/** i18n key segments (keys are lowerCamel): `not_for_sale` → `notForSale`. */
const STATUS_KEYS = {
  available: 'available',
  held: 'held',
  booked: 'booked',
  sold: 'sold',
  registered: 'registered',
  handed_over: 'handedOver',
  blocked: 'blocked',
  not_for_sale: 'notForSale',
} as const satisfies Record<UnitStatus, string>;
export const statusKey = <S extends UnitStatus>(s: S): (typeof STATUS_KEYS)[S] => STATUS_KEYS[s];

const FACING_KEYS = {
  north: 'north',
  south: 'south',
  east: 'east',
  west: 'west',
  north_east: 'northEast',
  north_west: 'northWest',
  south_east: 'southEast',
  south_west: 'southWest',
} as const satisfies Record<Facing, string>;
export type FacingKey = (typeof FACING_KEYS)[Facing];
/** The facing's key segment; null for a value outside the list. */
export const facingKey = (f: string): FacingKey | null =>
  f in FACING_KEYS ? FACING_KEYS[f as Facing] : null;

/** StatusBadge tone of a status (the unit status tokens, 14 §2). */
export const statusTone = (s: UnitStatus): string => s.replace(/_/g, '-');

export const ZOOMS = [75, 100, 125, 150] as const;
export type Zoom = (typeof ZOOMS)[number];

/** A facing in words; the raw value when it isn't one of the known facings. */
export function facingText(t: Translate, f: string): string {
  const k = facingKey(f);
  return k ? t(`re.facing.${k}`) : f;
}
