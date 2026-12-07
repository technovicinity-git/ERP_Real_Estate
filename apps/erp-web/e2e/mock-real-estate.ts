// Mock of the real-estate API for browser flows (P5-04, P5-06): the project picker, one project's
// availability grid, a unit's price breakdown, holds (one wins a race: `stealNextHold`), release,
// block/unblock. Prices come from the REAL pricing rules of @nexus/module-real-estate and status
// moves are checked against its status machine; erp-api's test/api/real-estate.test.ts covers the
// database side (row locks, the trigger, the expiry job).
import type {
  ApprovalRequestView,
  AvailabilityResponse,
  AvailabilityUnit,
  Facing,
  Hold,
  ProjectPickerItem,
  UnitPrice,
  UnitStatus,
} from '@nexus/contracts';
import {
  canTransition,
  computePrice,
  floorLabel,
  type PriceRate,
  type PriceRule,
} from '@nexus/module-real-estate';
import type { Route } from '@playwright/test';

import { MockAgents } from './mock-agents';
import { MockBookings } from './mock-bookings';
import { MockRental } from './mock-rental';
import { MockSales } from './mock-sales';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
let seq = 0x10000;
const nextId = () => uuid((seq += 1));
export const PROJECT_ID = uuid(0xe001);
export const BIG_PROJECT_ID = uuid(0xe002);

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const error = (route: Route, status: number, code: string, message: string) =>
  json(route, status, { error: { code, message, requestId: 'req_e2e' } });

const LIST = { id: uuid(0xe100), name: 'Launch 2026', effectiveFrom: '2026-01-01', active: true };
const RATES: PriceRate[] = [
  {
    id: uuid(0xe101),
    buildingId: null,
    floorFrom: null,
    floorTo: null,
    unitType: null,
    facing: null,
    ratePerSft: '5000.00',
  },
  {
    id: uuid(0xe102),
    buildingId: null,
    floorFrom: 6,
    floorTo: null,
    unitType: null,
    facing: null,
    ratePerSft: '5500.00',
  },
];
const RULES: PriceRule[] = [
  {
    id: uuid(0xe111),
    ruleType: 'facing',
    label: 'South facing',
    floorFrom: null,
    floorTo: null,
    facing: 'south',
    unitType: null,
    viewNote: null,
    basis: 'fixed',
    value: '100000',
  },
];

const FACING_BY_POSITION: Record<string, Facing> = { A: 'south', B: 'north', C: 'east', D: 'west' };
// Seeded statuses (top floors sold first, a landowner unit, a blocked one).
const SEED: Record<string, UnitStatus> = {
  'A-10': 'sold',
  'B-10': 'sold',
  'C-10': 'booked',
  'B-9': 'held',
  'C-9': 'sold',
  'D-8': 'blocked',
  'A-1': 'not_for_sale',
  'B-1': 'not_for_sale',
};

function building(code: string, name: string, floors: number, positions: string[]) {
  const id = nextId();
  const levels = Array.from({ length: floors }, (_, i) => i);
  return {
    building: {
      id,
      code,
      name,
      floors: levels.map((level) => ({
        id: nextId(),
        level,
        label: floorLabel(level),
      })),
    },
    positions,
  };
}

export class MockRealEstate {
  /** Bookings, applicants and payment plans (P5-07, P5-08). */
  readonly bookings: MockBookings;
  /** Sales, Sale 360° and money receipts (P5-09, P5-10). */
  readonly sales = new MockSales();
  /** Agents & commissions, construction (P5-13, P5-14). */
  readonly agents = new MockAgents();
  readonly rental = new MockRental();
  /** Set by a test: the next hold loses the race (someone else held the unit first). */
  stealNextHold = false;
  holds: Hold[] = [];
  private projects: ProjectPickerItem[] = [
    {
      id: PROJECT_ID,
      code: 'LV',
      name: 'Lake View Residence',
      nameBn: 'লেক ভিউ রেসিডেন্স',
      projectType: 'apartment',
      status: 'launched',
    },
    {
      id: BIG_PROJECT_ID,
      code: 'GT',
      name: 'Grand Towers',
      nameBn: null,
      projectType: 'apartment',
      status: 'launched',
    },
  ];
  private data = new Map<string, AvailabilityResponse>();

  constructor(approvals: ApprovalRequestView[] = []) {
    this.bookings = new MockBookings(approvals, {
      unit: (id) => this.unit(id),
      projectOf: (u) =>
        [...this.data.entries()].find(([, d]) => d.units.includes(u))?.[0] ?? PROJECT_ID,
      price: (u) => this.unitPrice(u),
      move: (u, to) => this.move(u, to),
    });
    this.data.set(
      PROJECT_ID,
      this.project(PROJECT_ID, [
        building('A', 'Tower A', 11, ['A', 'B', 'C', 'D']),
        building('B', 'Tower B', 6, ['A', 'B']),
      ]),
    );
    // 500 units in one building: 50 floors × 10 columns (the P5-04 performance fixture).
    this.data.set(
      BIG_PROJECT_ID,
      this.project(
        BIG_PROJECT_ID,
        [building('T', 'Grand Tower', 50, ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'])],
        true,
      ),
    );
  }

  private project(
    id: string,
    buildings: ReturnType<typeof building>[],
    plain = false,
  ): AvailabilityResponse {
    const p = this.projects.find((x) => x.id === id)!;
    const units: AvailabilityUnit[] = [];
    for (const { building: b, positions } of buildings) {
      for (const f of b.floors) {
        if (f.level === 0 && !plain) continue; // ground floor: parking
        for (const pos of positions) {
          const code = plain ? `${b.code}${pos}-${f.level}` : `${pos}-${f.level}`;
          const status = (b.code === 'A' && !plain && SEED[code]) || 'available';
          const facing = FACING_BY_POSITION[pos] ?? 'north';
          const unit: AvailabilityUnit = {
            id: nextId(),
            code,
            buildingId: b.id,
            floorId: f.id,
            level: f.level,
            position: pos,
            unitType: 'flat',
            sizeSft: pos === 'A' || pos === '1' ? '1450.0000' : '1250.0000',
            sizeKatha: null,
            bedrooms: 3,
            facing,
            view: pos === 'A' ? 'Lake view' : null,
            corner: pos === 'A' || pos === 'D',
            ownership: status === 'not_for_sale' ? 'landowner' : 'developer',
            status,
            total: '0.00',
            version: 1,
            hold:
              status === 'held'
                ? {
                    id: nextId(),
                    expiresAt: new Date(Date.now() + 22 * 3_600_000).toISOString(),
                    holderName: 'Rahim Uddin',
                    draft: false,
                    bookingId: null,
                  }
                : null,
            blockReason: status === 'blocked' ? 'Site office' : null,
          };
          unit.total = this.price(unit).total;
          units.push(unit);
        }
      }
    }
    return {
      project: {
        id: p.id,
        code: p.code,
        name: p.name,
        nameBn: p.nameBn,
        projectType: p.projectType,
        status: p.status,
      },
      buildings: buildings.map((b) => b.building),
      units,
      holdHours: 48,
      holdMaxHours: 168,
      updatedAt: new Date().toISOString(),
    };
  }

  private price(u: AvailabilityUnit) {
    return computePrice(
      {
        id: u.id,
        buildingId: u.buildingId,
        level: u.level,
        unitType: u.unitType,
        facing: u.facing,
        viewNote: u.view,
        corner: u.corner,
        sizeSft: u.sizeSft,
        sizeKatha: u.sizeKatha,
        ownership: u.ownership,
        baseRatePerSft: '0.00',
        basePrice: '0.00',
        parkingIncluded: false,
        parkingPrice: '300000.00',
        utilityCharge: '250000.00',
        otherCharges: '0.00',
      },
      LIST,
      RATES,
      RULES,
    );
  }

  private unitPrice(u: AvailabilityUnit): UnitPrice {
    const p = this.price(u);
    return {
      unitId: u.id,
      date: LIST.effectiveFrom,
      priceList: { id: LIST.id, name: LIST.name, effectiveFrom: LIST.effectiveFrom },
      rateSource: p.rateSource,
      ratePerSft: p.ratePerSft,
      area: p.area,
      base: p.base,
      premiums: p.premiums,
      premiumTotal: p.premiumTotal,
      parking: p.parking,
      utility: p.utility,
      other: p.other,
      total: p.total,
    };
  }

  private unit(id: string): AvailabilityUnit | undefined {
    for (const d of this.data.values()) {
      const u = d.units.find((x) => x.id === id);
      if (u) return u;
    }
    return undefined;
  }

  /** A unit by code in the first project (tests). */
  unitByCode(code: string): AvailabilityUnit {
    return this.data.get(PROJECT_ID)!.units.find((u) => u.code === code)!;
  }

  private move(u: AvailabilityUnit, to: UnitStatus) {
    if (!canTransition(u.status, to)) throw new Error(`${u.status} → ${to}`);
    u.status = to;
    u.version += 1;
  }

  claims(path: string) {
    return (
      path.startsWith('/real-estate/') || this.bookings.claims(path) || this.sales.claims(path)
    );
  }

  handle(
    route: Route,
    method: string,
    path: string,
    body: unknown,
    query: URLSearchParams,
    headers: Record<string, string> = {},
  ) {
    if (this.agents.claims(path)) return this.agents.handle(route, method, path, body);
    if (this.rental.claims(path)) return this.rental.handle(route, method, path, body);
    if (this.sales.claims(path))
      return this.sales.handle(route, method, path, body, query, headers);
    if (this.bookings.claims(path)) return this.bookings.handle(route, method, path, body, query);
    if (method === 'GET' && path === '/real-estate/projects')
      return json(route, 200, { items: this.projects });
    if (method === 'GET' && path === '/real-estate/availability') {
      const d = this.data.get(query.get('projectId') ?? '');
      if (!d) return error(route, 404, 'NOT_FOUND', 'Project not found');
      return json(route, 200, d);
    }
    let m = /^\/real-estate\/units\/([^/]+)\/price$/.exec(path);
    if (method === 'GET' && m) {
      const u = this.unit(m[1]!);
      if (!u) return error(route, 404, 'NOT_FOUND', 'Unit not found');
      return json(route, 200, this.unitPrice(u));
    }
    if (method === 'POST' && path === '/real-estate/holds') {
      const b = body as { unitId: string; customerName?: string; hours?: number; version?: number };
      const u = this.unit(b.unitId);
      if (!u) return error(route, 404, 'NOT_FOUND', 'Unit not found');
      if (this.stealNextHold) {
        // Another session won: the unit is held by someone else now.
        this.stealNextHold = false;
        this.move(u, 'held');
        u.hold = {
          id: nextId(),
          expiresAt: new Date(Date.now() + 48 * 3_600_000).toISOString(),
          holderName: 'Another customer',
          draft: false,
          bookingId: null,
        };
      }
      if (u.status !== 'available')
        return error(route, 409, 'UNIT_NOT_AVAILABLE', `${u.code} is not available`);
      const now = new Date();
      const hold: Hold = {
        id: nextId(),
        unitId: u.id,
        unitCode: u.code,
        partyId: null,
        customerName: b.customerName ?? '',
        phone: null,
        heldAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + (b.hours ?? 48) * 3_600_000).toISOString(),
        holdMoney: '0.00',
        status: 'active',
        note: null,
      };
      this.move(u, 'held');
      u.hold = {
        id: hold.id,
        expiresAt: hold.expiresAt,
        holderName: hold.customerName,
        draft: false,
        bookingId: null,
      };
      this.holds.push(hold);
      return json(route, 201, { hold, unitVersion: u.version });
    }
    m = /^\/real-estate\/holds\/([^/]+)\/release$/.exec(path);
    if (method === 'POST' && m) {
      const u = [...this.data.values()].flatMap((d) => d.units).find((x) => x.hold?.id === m![1]);
      if (!u) return error(route, 409, 'INVALID_STATE', 'The hold is over already');
      this.move(u, 'available');
      u.hold = null;
      return json(route, 200, { holdId: m[1], status: 'released', unitStatus: 'available' });
    }
    m = /^\/real-estate\/units\/([^/]+)\/(block|unblock)$/.exec(path);
    if (method === 'POST' && m) {
      const u = this.unit(m[1]!);
      if (!u) return error(route, 404, 'NOT_FOUND', 'Unit not found');
      const to = m[2] === 'block' ? 'blocked' : 'available';
      if (!canTransition(u.status, to))
        return error(route, 409, 'UNIT_NOT_AVAILABLE', `${u.code} is ${u.status}`);
      this.move(u, to);
      u.blockReason = to === 'blocked' ? (body as { reason: string }).reason : null;
      return json(route, 200, { unitId: u.id, status: u.status, version: u.version });
    }
    return error(route, 404, 'NOT_FOUND', `No mock for ${method} ${path}`);
  }
}
