// Record rules shared by the form and the API (P2-09): conditional flags, formulas, validation.
import { describe, expect, it } from 'vitest';

import {
  EntityDefinitionSchema,
  fieldFlags,
  validateRecord,
  withFormulas,
} from '../../src/index.js';
import { bookingEntity, unitEntity } from '../fixtures/samples.js';

const ctx = { today: '2026-12-04', settings: {} };
const unit = EntityDefinitionSchema.parse(unitEntity);

describe('fieldFlags', () => {
  it('evaluates conditional required/hidden; computed fields are read-only', () => {
    const facing = unit.fields.find((f) => f.key === 'facing')!;
    expect(fieldFlags(facing, { unit_type: 'apartment' }, ctx).required).toBe(true);
    expect(fieldFlags(facing, { unit_type: 'plot' }, ctx).required).toBe(false);
    const rent = unit.fields.find((f) => f.key === 'monthly_rent')!;
    expect(fieldFlags(rent, { is_rentable: false }, ctx).hidden).toBe(true);
    expect(fieldFlags(rent, { is_rentable: true }, ctx).hidden).toBe(false);
    const price = unit.fields.find((f) => f.key === 'price')!;
    expect(fieldFlags(price, {}, ctx).readOnly).toBe(true);
    // A form placement can override.
    expect(fieldFlags(facing, { unit_type: 'plot' }, ctx, { required: true }).required).toBe(true);
  });
});

describe('formulas and validation', () => {
  it('computes formulas exactly', () => {
    expect(withFormulas(unit, { area_sft: '1250.50', rate_per_sft: '8500.00' }, ctx)['price']).toBe(
      '10629250.00',
    );
  });

  it('reports the same problems the API would', () => {
    const problems = validateRecord(
      unit,
      { unit_type: 'apartment', area_sft: 'abc', code: 'u 1' },
      ctx,
    );
    expect(problems.details.map((d) => `${d.path}:${d.code}`).sort()).toEqual(
      [
        'area_sft:invalid_type',
        'code:invalid_format',
        'facing:required',
        'project_id:required',
      ].sort(),
    );
    const ok = validateRecord(
      unit,
      { code: 'A-1', project_id: '0190f0b4-0000-7000-8000-000000000001', unit_type: 'plot' },
      ctx,
    );
    expect(ok.details).toEqual([]);
  });

  it('validates child rows against the child entity', () => {
    const booking = EntityDefinitionSchema.parse(bookingEntity);
    const child = EntityDefinitionSchema.parse({
      key: 'real_estate.booking_installment',
      module: 'real_estate',
      table: 're_booking_installments',
      label: { en: 'Installment' },
      labelPlural: { en: 'Installments' },
      scope: 'company',
      kind: 'child',
      titleField: 'amount',
      permissionsKey: 're.booking',
      fields: [
        {
          key: 'booking_id',
          type: 'lookup',
          storage: 'column',
          label: { en: 'B' },
          lookup: { entity: 'real_estate.booking' },
        },
        {
          key: 'amount',
          type: 'money',
          storage: 'column',
          required: true,
          label: { en: 'Amount' },
        },
      ],
    });
    const problems = validateRecord(booking, { installments: [{ amount: '1.999' }, {}] }, ctx, {
      children: { installments: child },
    });
    expect(
      problems.details
        .filter((d) => d.path.startsWith('installments'))
        .map((d) => `${d.path}:${d.code}`),
    ).toEqual(['installments[0].amount:too_precise', 'installments[1].amount:required']);
  });
});
