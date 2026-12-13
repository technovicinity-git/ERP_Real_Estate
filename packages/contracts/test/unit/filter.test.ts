import { describe, expect, it } from 'vitest';

import { AppError } from '../../src/errors.js';
import {
  type Filter,
  FILTER_LIMITS,
  FilterSchema,
  measure,
  parseFilterParam,
} from '../../src/filter.js';

const cond = (field: string, op: string, value?: unknown) =>
  value === undefined ? { field, op } : { field, op, value };

const accepts = (input: unknown) => expect(FilterSchema.safeParse(input).success).toBe(true);
const rejects = (input: unknown) => expect(FilterSchema.safeParse(input).success).toBe(false);

/** Runs `fn` and returns the AppError it throws (fails the test if it doesn't throw one). */
function appErrorOf(fn: () => unknown): AppError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    return error as AppError;
  }
  throw new Error('expected an AppError to be thrown');
}

describe('07 §3 example', () => {
  const example = {
    and: [
      { field: 'status', op: 'in', value: ['available', 'held'] },
      { field: 'project_id', op: 'eq', value: '0190f5a2-0000-7000-8000-000000000001' },
      { field: 'cf.facing', op: 'eq', value: 'south' },
      {
        or: [
          { field: 'size_sft', op: 'gte', value: 1200 },
          { field: 'unit_type', op: 'eq', value: 'duplex' },
        ],
      },
    ],
  };

  it('parses unchanged from the URL parameter', () => {
    expect(parseFilterParam(JSON.stringify(example))).toEqual(example);
  });

  it('measures depth 3 and 5 conditions', () => {
    expect(measure(example as Filter)).toEqual({ depth: 3, conditions: 5 });
  });
});

describe('operators and their values', () => {
  it.each(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains'])('%s takes a scalar', (op) => {
    accepts(cond('amount', op, '125000.00'));
    accepts(cond('size_sft', op, 1200));
    accepts(cond('active', op, true));
    rejects(cond('amount', op, ['a']));
    rejects(cond('amount', op, null));
    rejects(cond('amount', op));
    rejects(cond('amount', op, { nested: 1 }));
  });

  it.each(['in', 'nin'])('%s takes a non-empty list of scalars', (op) => {
    accepts(cond('status', op, ['available', 'held']));
    rejects(cond('status', op, []));
    rejects(cond('status', op, 'available'));
    rejects(
      cond(
        'status',
        op,
        Array.from({ length: FILTER_LIMITS.maxListItems + 1 }, () => 'x'),
      ),
    );
  });

  it.each(['like', 'ilike'])('%s takes a non-empty string', (op) => {
    accepts(cond('name', op, '%rahim%'));
    rejects(cond('name', op, ''));
    rejects(cond('name', op, 5));
  });

  it('between takes exactly two scalars', () => {
    accepts(cond('due_date', 'between', ['2026-01-01', '2026-01-31']));
    rejects(cond('due_date', 'between', ['2026-01-01']));
    rejects(cond('due_date', 'between', ['a', 'b', 'c']));
  });

  it.each(['is_null', 'not_null'])('%s takes no value', (op) => {
    accepts(cond('deleted_at', op));
    rejects(cond('deleted_at', op, true));
  });

  it('date_rel takes a known relative period', () => {
    accepts(cond('due_date', 'date_rel', 'this_month'));
    accepts(cond('due_date', 'date_rel', 'last_7_days'));
    rejects(cond('due_date', 'date_rel', 'next_century'));
  });

  it('rejects unknown operators', () => {
    rejects(cond('status', 'regex', '.*'));
    rejects(cond('status', 'EQ', 'x'));
  });

  it('rejects non-finite numbers', () => {
    rejects(cond('amount', 'gt', Number.POSITIVE_INFINITY));
    rejects(cond('amount', 'gt', Number.NaN));
  });
});

describe('field paths', () => {
  it.each(['status', 'project_id', 'cf.facing', 'customer.name', 'a1_b2'])(
    'accepts %s',
    (field) => {
      accepts(cond(field, 'eq', 'x'));
    },
  );

  it.each([
    'customer.address.city', // two relation levels
    'Status',
    '1status',
    '_status',
    'name;drop table units',
    "name' or '1'='1",
    'cf->>facing',
    'customer.',
    '',
  ])('rejects %j', (field) => {
    rejects(cond(field, 'eq', 'x'));
  });
});

describe('structure', () => {
  it('rejects empty and/or groups', () => {
    rejects({ and: [] });
    rejects({ or: [] });
  });

  it('rejects mixing a condition with a group, or unknown keys', () => {
    rejects({ field: 'status', op: 'eq', value: 'x', and: [cond('a', 'eq', 1)] });
    rejects({ and: [cond('a', 'eq', 1)], or: [cond('b', 'eq', 2)] });
    rejects({ field: 'status', op: 'eq', value: 'x', sql: '1=1' });
  });

  it.each([null, 'status=available', 42, [], {}])('rejects non-filter value %j', (value) => {
    rejects(value);
  });
});

describe('limits', () => {
  const nest = (levels: number): Filter =>
    levels === 1 ? (cond('a', 'eq', 1) as Filter) : { and: [nest(levels - 1)] };

  it(`accepts depth ${FILTER_LIMITS.maxDepth}`, () => {
    accepts(nest(FILTER_LIMITS.maxDepth));
  });

  it(`rejects depth ${FILTER_LIMITS.maxDepth + 1}`, () => {
    rejects(nest(FILTER_LIMITS.maxDepth + 1));
  });

  it(`accepts ${FILTER_LIMITS.maxConditions} conditions and rejects one more`, () => {
    const many = (n: number) => ({ and: Array.from({ length: n }, (_, i) => cond('a', 'eq', i)) });
    accepts(many(FILTER_LIMITS.maxConditions));
    rejects(many(FILTER_LIMITS.maxConditions + 1));
  });
});

describe('parseFilterParam', () => {
  it('BAD_REQUEST for invalid JSON', () => {
    const error = appErrorOf(() => parseFilterParam('{"field": "status",'));
    expect(error.code).toBe('BAD_REQUEST');
    expect(error.status).toBe(400);
  });

  it('BAD_REQUEST for oversize input', () => {
    const error = appErrorOf(() => parseFilterParam(' '.repeat(FILTER_LIMITS.maxRawLength + 1)));
    expect(error.code).toBe('BAD_REQUEST');
  });

  it('VALIDATION_FAILED with readable details for an invalid filter', () => {
    const raw = JSON.stringify({ and: [cond('status', 'eq', 'ok'), cond('Bad Field', 'eq', 1)] });
    const error = appErrorOf(() => parseFilterParam(raw));
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.message).toBe('Filter is invalid');
    expect(error.details?.length).toBeGreaterThan(0);
  });

  it('rejects very deep nesting before schema validation (no stack exhaustion)', () => {
    let raw = JSON.stringify(cond('a', 'eq', 1));
    for (let i = 0; i < 5_000; i++) raw = `{"or":[${raw}]}`;
    const error = appErrorOf(() => parseFilterParam(raw.slice(0, FILTER_LIMITS.maxRawLength)));
    // Truncated JSON is a BAD_REQUEST; the untruncated version is checked below.
    expect(error.code).toBe('BAD_REQUEST');

    const deep = Array.from({ length: 50 }).reduce<string>((inner) => `{"or":[${inner}]}`, '{}');
    expect(appErrorOf(() => parseFilterParam(deep)).code).toBe('VALIDATION_FAILED');
  });

  it('ignores and/or keys that are not arrays when measuring raw depth', () => {
    expect(appErrorOf(() => parseFilterParam('{"and": "x"}')).code).toBe('VALIDATION_FAILED');
  });
});
