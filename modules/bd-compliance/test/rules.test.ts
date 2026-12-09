import { ModuleManifestSchema } from '@nexus/core-metadata';
import { describe, expect, it } from 'vitest';

import { manifest } from '../src/manifest.js';
import {
  checkSlabs,
  depositJournal,
  pickPropertyVat,
  pickWithholding,
  propertyKindOf,
  type SlabRow,
  vatOn,
  type VatRateRow,
  withheld,
  type WithholdingRateRow,
} from '../src/rules.js';
import { STANDARD_VAT_RATES, STANDARD_WITHHOLDING_RATES } from '../src/standard.js';

const vat = (over: Partial<VatRateRow> & { id: string; code: string }): VatRateRow => ({
  kind: 'property',
  rate: '2',
  propertyKind: 'apartment',
  areaFrom: null,
  areaTo: null,
  districts: null,
  validFrom: null,
  validTo: null,
  active: true,
  ...over,
});

/** The standard property rates as rows. */
const STANDARD: VatRateRow[] = STANDARD_VAT_RATES.map((r, i) => ({
  id: `v${i}`,
  code: r.code,
  kind: r.kind,
  rate: r.rate,
  propertyKind: r.propertyKind ?? null,
  areaFrom: r.areaFrom ?? null,
  areaTo: r.areaTo ?? null,
  districts: null,
  validFrom: null,
  validTo: null,
  active: true,
}));

describe('propertyKindOf', () => {
  it('maps unit types to property VAT kinds', () => {
    expect(propertyKindOf('flat')).toBe('apartment');
    expect(propertyKindOf('penthouse')).toBe('apartment');
    expect(propertyKindOf('plot')).toBe('plot');
    expect(propertyKindOf('shop')).toBe('commercial');
    expect(propertyKindOf('parking')).toBe('parking');
    expect(propertyKindOf('boat')).toBeNull();
  });
});

describe('pickPropertyVat', () => {
  const at = { district: 'Dhaka', date: '2026-12-09' };
  it('takes the size slab holding the unit (bounds included)', () => {
    expect(pickPropertyVat(STANDARD, { kind: 'apartment', areaSft: '1100', ...at })?.code).toBe(
      'PVAT-APT-1100',
    );
    expect(pickPropertyVat(STANDARD, { kind: 'apartment', areaSft: '1250', ...at })).toEqual({
      id: 'v7',
      code: 'PVAT-APT-1600',
      rate: '4.50',
    });
    expect(pickPropertyVat(STANDARD, { kind: 'apartment', areaSft: '2400', ...at })?.code).toBe(
      'PVAT-APT-1601',
    );
    expect(pickPropertyVat(STANDARD, { kind: 'plot', areaSft: '3600', ...at })?.code).toBe(
      'PVAT-PLOT',
    );
  });

  it('a unit without a size only takes a rate without bounds', () => {
    expect(pickPropertyVat(STANDARD, { kind: 'apartment', areaSft: null, ...at })).toBeNull();
    expect(pickPropertyVat(STANDARD, { kind: 'commercial', areaSft: null, ...at })?.code).toBe(
      'PVAT-COMM',
    );
  });

  it('a rate for the district beats one for anywhere; others do not apply', () => {
    const rates = [
      vat({ id: 'a', code: 'ANY', rate: '2' }),
      vat({ id: 'b', code: 'DHAKA', rate: '3', districts: 'Dhaka, Gazipur' }),
      vat({ id: 'c', code: 'CTG', rate: '4', districts: 'Chattogram' }),
    ];
    expect(pickPropertyVat(rates, { kind: 'apartment', areaSft: '900', ...at })?.code).toBe(
      'DHAKA',
    );
    expect(
      pickPropertyVat(rates, {
        kind: 'apartment',
        areaSft: '900',
        district: 'gazipur',
        date: at.date,
      })?.code,
    ).toBe('DHAKA');
    expect(
      pickPropertyVat(rates, {
        kind: 'apartment',
        areaSft: '900',
        district: 'Khulna',
        date: at.date,
      })?.code,
    ).toBe('ANY');
  });

  it('only rates in force and active count', () => {
    const rates = [
      vat({ id: 'old', code: 'OLD', validTo: '2025-06-30' }),
      vat({ id: 'off', code: 'OFF', active: false }),
      vat({ id: 'new', code: 'NEW', validFrom: '2025-07-01', rate: '2.5' }),
    ];
    expect(pickPropertyVat(rates, { kind: 'apartment', areaSft: '900', ...at })?.code).toBe('NEW');
    expect(
      pickPropertyVat(rates, {
        kind: 'apartment',
        areaSft: '900',
        district: null,
        date: '2025-01-01',
      })?.code,
    ).toBe('OLD');
  });
});

describe('vatOn / withheld', () => {
  it('works to the paisa, half up', () => {
    expect(vatOn('1500000', '2')).toBe('30000.00');
    expect(vatOn('333.33', '4.5')).toBe('15.00');
    expect(withheld('10000', '7.5')).toBe('750.00');
    expect(withheld('0.10', '5')).toBe('0.01');
  });
});

const wh = (
  over: Partial<WithholdingRateRow> & { id: string; code: string },
): WithholdingRateRow => ({
  kind: 'vds',
  appliesTo: 'both',
  isDefault: false,
  rate: '7.5',
  rateNoTin: null,
  minAmount: '0',
  validFrom: null,
  validTo: null,
  active: true,
  ...over,
});
const base = {
  profileRateId: null,
  exempt: false,
  supplies: 'goods' as const,
  amount: '100000',
  hasTin: true,
  date: '2026-12-09',
};

describe('pickWithholding', () => {
  const rates = [
    wh({ id: 'goods', code: 'S065.00', appliesTo: 'goods', isDefault: true, rate: '7.5' }),
    wh({ id: 'build', code: 'S004.00', appliesTo: 'services', rate: '7.5' }),
    wh({ id: 'ads', code: 'S007.00', appliesTo: 'services', rate: '15' }),
    wh({ id: 'tds', kind: 'tds', code: 'ITA-89', isDefault: true, rate: '3' }),
    wh({
      id: 'prof',
      kind: 'tds',
      code: 'ITA-90',
      appliesTo: 'services',
      rate: '10',
      rateNoTin: '15',
    }),
  ];
  const slabs: SlabRow[] = [
    { rateId: 'tds', amountFrom: '0', amountTo: '5000000', rate: '3' },
    { rateId: 'tds', amountFrom: '5000000.01', amountTo: '20000000', rate: '5' },
    { rateId: 'tds', amountFrom: '20000000.01', amountTo: null, rate: '7' },
  ];

  it('the supplier’s profile rate wins; else the default for goods or services', () => {
    expect(pickWithholding(rates, slabs, { ...base, kind: 'vds' })).toEqual({
      rateId: 'goods',
      code: 'S065.00',
      pct: '7.50',
    });
    expect(pickWithholding(rates, slabs, { ...base, kind: 'vds', profileRateId: 'ads' })?.pct).toBe(
      '15.00',
    );
    // No default VDS for services: the caller keeps its own (purchase settings).
    expect(
      pickWithholding(rates, slabs, { ...base, kind: 'vds', supplies: 'services' }),
    ).toBeNull();
  });

  it('an exempt supplier pays none', () => {
    expect(pickWithholding(rates, slabs, { ...base, kind: 'tds', exempt: true })).toEqual({
      rateId: null,
      code: null,
      pct: '0.00',
    });
  });

  it('TDS steps by the bill’s amount', () => {
    expect(pickWithholding(rates, slabs, { ...base, kind: 'tds', amount: '5000000' })?.pct).toBe(
      '3.00',
    );
    expect(pickWithholding(rates, slabs, { ...base, kind: 'tds', amount: '6000000' })?.pct).toBe(
      '5.00',
    );
    expect(pickWithholding(rates, slabs, { ...base, kind: 'tds', amount: '25000000' })?.pct).toBe(
      '7.00',
    );
    // Without the amount the rate's own % applies.
    expect(pickWithholding(rates, slabs, { ...base, kind: 'tds', amount: null })?.pct).toBe('3.00');
  });

  it('a payee without a TIN pays the higher no-TIN rate; below the minimum nothing', () => {
    const noTin = { ...base, kind: 'tds' as const, profileRateId: 'prof', hasTin: false };
    expect(pickWithholding(rates, slabs, noTin)?.pct).toBe('15.00');
    expect(pickWithholding(rates, slabs, { ...noTin, hasTin: true })?.pct).toBe('10.00');
    const min = [wh({ id: 'm', code: 'M', isDefault: true, minAmount: '25000' })];
    expect(pickWithholding(min, [], { ...base, kind: 'vds', amount: '24999.99' })?.pct).toBe(
      '0.00',
    );
    expect(pickWithholding(min, [], { ...base, kind: 'vds', amount: '25000' })?.pct).toBe('7.50');
  });

  it('a profile rate not in force falls back to the default', () => {
    const r = [...rates, wh({ id: 'gone', code: 'GONE', rate: '1', validTo: '2020-01-01' })];
    expect(pickWithholding(r, slabs, { ...base, kind: 'vds', profileRateId: 'gone' })?.code).toBe(
      'S065.00',
    );
  });
});

describe('checkSlabs', () => {
  it('accepts steps in order and finds overlaps and bad ranges', () => {
    expect(
      checkSlabs([
        { amountFrom: '5000000.01', amountTo: null, rate: '5' },
        { amountFrom: '0', amountTo: '5000000', rate: '3' },
      ]),
    ).toEqual([]);
    expect(
      checkSlabs([
        { amountFrom: '0', amountTo: '100', rate: '3' },
        { amountFrom: '100', amountTo: '200', rate: '5' },
      ]).map((i) => i.code),
    ).toEqual(['slab_overlap']);
    expect(
      checkSlabs([{ amountFrom: '50', amountTo: '10', rate: '3' }]).map((i) => i.code),
    ).toEqual(['slab_range']);
    expect(
      checkSlabs([
        { amountFrom: '0', amountTo: null, rate: '3' },
        { amountFrom: '100', amountTo: null, rate: '5' },
      ]).map((i) => i.code),
    ).toEqual(['slab_overlap']);
  });
});

describe('depositJournal', () => {
  it('debits the payable per supplier and credits the bank with the total', () => {
    expect(
      depositJournal({
        payableAccountId: '2123',
        cashAccountId: '1112',
        lines: [
          { partyId: 'b', amount: '750' },
          { partyId: 'a', amount: '300.50' },
          { partyId: 'b', amount: '250' },
        ],
        narration: 'VDS',
      }),
    ).toEqual([
      { accountId: '2123', partyId: 'a', debit: '300.50', narration: 'VDS' },
      { accountId: '2123', partyId: 'b', debit: '1000.00', narration: 'VDS' },
      { accountId: '1112', credit: '1300.50', narration: 'VDS' },
    ]);
  });
});

describe('standard data and manifest', () => {
  it('standard codes are unique and slabs are in order', () => {
    expect(new Set(STANDARD_VAT_RATES.map((r) => r.code)).size).toBe(STANDARD_VAT_RATES.length);
    const keys = STANDARD_WITHHOLDING_RATES.map((r) => `${r.kind}:${r.code}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const r of STANDARD_WITHHOLDING_RATES)
      if (r.slabs)
        expect(
          checkSlabs(r.slabs.map((s) => ({ amountFrom: s.from, amountTo: s.to, rate: s.rate }))),
        ).toEqual([]);
  });

  it('the manifest is valid', () => {
    const parsed = ModuleManifestSchema.safeParse(manifest);
    expect(parsed.success, JSON.stringify(parsed.error?.issues.slice(0, 3))).toBe(true);
  });
});
