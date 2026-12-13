// Real-estate contracts (P5-01..P5-06): hold requests need a customer, phone and hours are
// checked, block needs a reason, the availability and price payloads parse.
import { describe, expect, it } from 'vitest';

import {
  AvailabilityQuerySchema,
  AvailabilityResponseSchema,
  BlockUnitRequestSchema,
  CreateHoldRequestSchema,
  HoldSchema,
  ReleaseHoldRequestSchema,
  UnblockUnitRequestSchema,
  UNIT_STATUSES,
  UnitPriceQuerySchema,
  UnitPriceSchema,
  UnitStatusChangeResponseSchema,
} from '../../src/index.js';

const ID = '0190f5a2-0000-7000-8000-000000000001';

describe('hold requests', () => {
  it('need a customer record or a typed name', () => {
    expect(CreateHoldRequestSchema.safeParse({ unitId: ID }).success).toBe(false);
    expect(CreateHoldRequestSchema.safeParse({ unitId: ID, customerName: '  ' }).success).toBe(
      false,
    );
    expect(CreateHoldRequestSchema.parse({ unitId: ID, customerName: ' Karim ' })).toMatchObject({
      customerName: 'Karim',
    });
    expect(CreateHoldRequestSchema.safeParse({ unitId: ID, partyId: ID }).success).toBe(true);
  });

  it('check phone, hours and hold money', () => {
    const base = { unitId: ID, customerName: 'Karim' };
    expect(CreateHoldRequestSchema.safeParse({ ...base, phone: '01711-000000' }).success).toBe(
      true,
    );
    expect(CreateHoldRequestSchema.safeParse({ ...base, phone: 'call me' }).success).toBe(false);
    expect(CreateHoldRequestSchema.safeParse({ ...base, hours: 0 }).success).toBe(false);
    expect(CreateHoldRequestSchema.safeParse({ ...base, hours: 1.5 }).success).toBe(false);
    expect(CreateHoldRequestSchema.safeParse({ ...base, holdMoney: '50000.00' }).success).toBe(
      true,
    );
    expect(CreateHoldRequestSchema.safeParse({ ...base, holdMoney: '5e4' }).success).toBe(false);
  });

  it('release, block and unblock', () => {
    expect(ReleaseHoldRequestSchema.parse({})).toEqual({});
    expect(BlockUnitRequestSchema.safeParse({ reason: ' ' }).success).toBe(false);
    expect(BlockUnitRequestSchema.parse({ reason: 'Site office', version: 2 })).toEqual({
      reason: 'Site office',
      version: 2,
    });
    expect(UnblockUnitRequestSchema.parse({ reason: null })).toEqual({ reason: null });
    expect(
      UnitStatusChangeResponseSchema.safeParse({ unitId: ID, status: 'held', version: 3 }).success,
    ).toBe(true);
    expect(
      UnitStatusChangeResponseSchema.safeParse({ unitId: ID, status: 'gone', version: 3 }).success,
    ).toBe(false);
  });
});

describe('payloads', () => {
  it('queries', () => {
    expect(AvailabilityQuerySchema.safeParse({ projectId: 'x' }).success).toBe(false);
    expect(UnitPriceQuerySchema.parse({})).toEqual({});
    expect(UnitPriceQuerySchema.safeParse({ date: '06/12/2026' }).success).toBe(false);
  });

  it('a price breakdown and an availability grid parse', () => {
    expect(
      UnitPriceSchema.parse({
        unitId: ID,
        date: '2026-12-06',
        priceList: { id: ID, name: 'Launch', effectiveFrom: '2026-01-01' },
        rateSource: 'price_list',
        ratePerSft: '5500.00',
        area: '1450.0000',
        base: '7975000.00',
        premiums: [{ ruleId: ID, kind: 'floor', label: 'Floor 4+', amount: '145000.00' }],
        premiumTotal: '145000.00',
        parking: '0.00',
        utility: '0.00',
        other: '0.00',
        total: '8120000.00',
      }).total,
    ).toBe('8120000.00');
    const grid = AvailabilityResponseSchema.parse({
      project: {
        id: ID,
        code: 'LV',
        name: 'Lake View',
        nameBn: null,
        projectType: 'apartment',
        status: 'launched',
      },
      buildings: [
        { id: ID, code: 'A', name: 'Tower A', floors: [{ id: ID, level: 0, label: 'G' }] },
      ],
      units: [
        {
          id: ID,
          code: 'A-1',
          buildingId: ID,
          floorId: ID,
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
          status: 'held',
          total: '1.00',
          version: 2,
          hold: {
            id: ID,
            expiresAt: '2026-12-08T00:00:00.000Z',
            holderName: null,
            draft: false,
            bookingId: null,
          },
          blockReason: null,
        },
      ],
      holdHours: 48,
      holdMaxHours: 168,
      updatedAt: '2026-12-06T00:00:00.000Z',
    });
    expect(grid.units[0]!.hold?.holderName).toBeNull();
    expect(UNIT_STATUSES).toContain('not_for_sale');
    expect(
      HoldSchema.safeParse({
        id: ID,
        unitId: ID,
        unitCode: 'A-1',
        partyId: null,
        customerName: 'Karim',
        phone: null,
        heldAt: '2026-12-06T00:00:00.000Z',
        expiresAt: '2026-12-08T00:00:00.000Z',
        holdMoney: '0.00',
        status: 'active',
        note: null,
      }).success,
    ).toBe(true);
  });
});
