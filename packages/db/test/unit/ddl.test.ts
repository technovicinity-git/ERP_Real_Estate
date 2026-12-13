// DDL planner (P2-06, P2-05): create / add column / archive / indexes, and identifier safety.
import { describe, expect, it } from 'vitest';

import {
  cfExpressionText,
  columnType,
  indexName,
  planSchemaSync,
  type SchemaEntity,
  type SchemaState,
} from '../../src/index.js';

const NOW = new Date('2026-12-04T10:20:30Z');

const visit: SchemaEntity = {
  key: 'x.site_visit',
  table: 'x_site_visit',
  isCustom: true,
  scope: 'company',
  fields: [
    { key: 'visitor', type: 'text', storage: 'column', unique: true },
    { key: 'visits', type: 'int', storage: 'column', indexed: true },
    { key: 'amount', type: 'money', storage: 'column' },
    { key: 'unit_id', type: 'lookup', storage: 'column', lookup: { entity: 'real_estate.unit' } },
    { key: 'total', type: 'formula', storage: 'column' },
  ],
};
const unit: SchemaEntity = {
  key: 'real_estate.unit',
  table: 're_units',
  isCustom: false,
  scope: 'company',
  fields: [
    { key: 'code', type: 'text', storage: 'column', unique: true },
    { key: 'facing', type: 'select', storage: 'cf', indexed: true },
    { key: 'size', type: 'decimal', storage: 'cf', indexed: true },
    { key: 'tin', type: 'text', storage: 'cf', unique: true },
  ],
};

const empty = (): SchemaState => ({
  tables: new Map<string, Map<string, string>>([
    ['re_units', new Map()],
    ['tenants', new Map()],
    ['companies', new Map()],
  ]),
  indexes: new Map(),
});

describe('a new custom entity', () => {
  const plan = planSchemaSync([visit, unit], empty(), { now: NOW });

  it('creates the table with standard columns, typed fields, RLS and indexes', () => {
    expect(plan.map((s) => `${s.action} ${s.target}`)).toEqual([
      'create_table x.site_visit',
      'enable_rls x.site_visit',
      'enable_rls x.site_visit',
      'add_index x.site_visit',
      'add_index x.site_visit.visitor',
      'add_index x.site_visit.visits',
      'add_index x.site_visit.unit_id',
      'add_index real_estate.unit.cf.facing',
      'add_index real_estate.unit.cf.size',
      'add_index real_estate.unit.cf.tin',
      'add_foreign_key x.site_visit.unit_id',
    ]);
    const create = plan[0]!.sql;
    expect(create).toContain('"company_id" uuid NOT NULL REFERENCES "companies"("id")');
    expect(create).toContain(`"cf" jsonb DEFAULT '{}'::jsonb NOT NULL`);
    expect(create).toContain('"visits" bigint');
    expect(create).toContain('"amount" numeric(18,2)');
    expect(create).not.toContain('"total"'); // formulas are computed, not stored
    expect(plan[2]!.sql).toContain(
      `TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)`,
    );
    expect(plan[4]!.sql).toBe(
      'CREATE UNIQUE INDEX "cxu_x_site_visit_visitor" ON "x_site_visit" ("tenant_id", "company_id", "visitor") WHERE "deleted_at" IS NULL',
    );
  });

  it('indexes custom fields on base tables with the query expression', () => {
    expect(plan.find((s) => s.target === 'real_estate.unit.cf.size')!.sql).toBe(
      `CREATE INDEX "cfx_re_units_size" ON "re_units" ((nexus_cf_numeric("cf"->>'size')))`,
    );
    expect(plan.find((s) => s.target === 'real_estate.unit.cf.tin')!.sql).toBe(
      `CREATE UNIQUE INDEX "cfu_re_units_tin" ON "re_units" ("company_id", (("cf"->>'tin'))) WHERE "deleted_at" IS NULL AND "cf" ? 'tin'`,
    );
  });
});

describe('changing an existing custom table', () => {
  const state = (): SchemaState => {
    const s = empty();
    s.tables.set(
      'x_site_visit',
      new Map([
        ['id', 'uuid'],
        ['tenant_id', 'uuid'],
        ['company_id', 'uuid'],
        ['cf', 'jsonb'],
        ['visitor', 'text'],
        ['visits', 'text'], // type changed to int in metadata
        ['phone', 'text'], // field removed from metadata
        ['zz_old_20260101000000', 'text'],
      ]),
    );
    for (const name of [
      'cxi_x_site_visit_company',
      'cxu_x_site_visit_visitor',
      'cxi_x_site_visit_gone',
    ]) {
      s.indexes.set(name, 'x_site_visit');
    }
    return s;
  };

  it('only adds; removed or retyped columns are archived (renamed), never dropped', () => {
    const plan = planSchemaSync([visit], state(), { now: NOW });
    expect(plan.map((s) => s.sql)).toEqual([
      'ALTER TABLE "x_site_visit" RENAME COLUMN "visits" TO "zz_visits_20261204102030"',
      'ALTER TABLE "x_site_visit" RENAME COLUMN "phone" TO "zz_phone_20261204102030"',
      'ALTER TABLE "x_site_visit" ADD COLUMN "visits" bigint',
      'ALTER TABLE "x_site_visit" ADD COLUMN "amount" numeric(18,2)',
      'ALTER TABLE "x_site_visit" ADD COLUMN "unit_id" uuid',
      'CREATE INDEX "cxi_x_site_visit_visits" ON "x_site_visit" ("visits")',
      'CREATE INDEX "cxi_x_site_visit_unit_id" ON "x_site_visit" ("unit_id")',
      'DROP INDEX IF EXISTS "cxi_x_site_visit_gone"',
    ]);
    expect(plan.some((s) => /DROP (TABLE|COLUMN)/.test(s.sql))).toBe(false);
  });

  it('is idempotent once applied', () => {
    const s = empty();
    s.tables.set(
      'x_site_visit',
      new Map([
        ['visitor', 'text'],
        ['visits', 'bigint'],
        ['amount', 'numeric(18,2)'],
        ['unit_id', 'uuid'],
      ]),
    );
    for (const n of [
      'cxi_x_site_visit_company',
      'cxu_x_site_visit_visitor',
      'cxi_x_site_visit_visits',
      'cxi_x_site_visit_unit_id',
    ]) {
      s.indexes.set(n, 'x_site_visit');
    }
    expect(planSchemaSync([visit], s, { now: NOW })).toEqual([]);
  });
});

describe('identifier safety (SQL injection)', () => {
  const hostile = [
    'x_a"; drop table users; --',
    'x_A',
    'x_a b',
    "x_a'",
    'users',
    'x_' + 'a'.repeat(60),
  ];

  it.each(hostile)('refuses table name %j', (table) => {
    expect(() => planSchemaSync([{ ...visit, table }], empty())).toThrow(/must match x_/);
  });

  it.each(['a"; drop table users; --', 'Visits', 'id', 'tenant_id', 'cf', 'zz_x', 'x'])(
    'refuses field key %j as a column',
    (key) => {
      expect(() =>
        planSchemaSync([{ ...visit, fields: [{ key, type: 'text', storage: 'column' }] }], empty()),
      ).toThrow(/can't be a column name|reserved/);
    },
  );

  it('refuses hostile custom field keys in expressions', () => {
    expect(() => cfExpressionText("a'); drop table users; --", 'text')).toThrow(/Invalid/);
    expect(() =>
      planSchemaSync(
        [{ ...unit, fields: [{ key: "x')--", type: 'text', storage: 'cf', indexed: true }] }],
        empty(),
      ),
    ).toThrow(/Invalid custom field key/);
  });

  it('keeps index names within 63 characters', () => {
    const name = indexName('cfx', 'x_' + 'a'.repeat(38), 'b'.repeat(40));
    expect(name.length).toBeLessThanOrEqual(63);
    expect(name).toMatch(/^cfx_x_a+.*_[0-9a-f]{10}$/);
  });
});

describe('column types', () => {
  it('maps every stored field type; money/decimal are numeric, never float', () => {
    expect(columnType('money')).toBe('numeric(18,2)');
    expect(columnType('decimal')).toBe('numeric(18,4)');
    expect(columnType('datetime')).toBe('timestamp with time zone');
    expect(columnType('multiselect')).toBe('jsonb');
    expect(columnType('rollup')).toBeNull();
  });
});
