// SQL for custom fields stored in `cf jsonb` (docs/03 §5, P2-05). The SAME expression is used
// by the index the runtime creates for an `indexed`/`unique` field and by the filter/sort
// compiler (P2-07), so PostgreSQL can use the index: numbers and dates go through the
// IMMUTABLE helpers of migration 0015 (`nexus_cf_numeric`, `nexus_cf_date`,
// `nexus_cf_timestamptz`); text compares as `cf->>'key'`.
import { type SQL, sql } from 'drizzle-orm';

/** Field types as far as storage cares (mirrors core-metadata's FieldType). */
export type CfValueKind = 'text' | 'numeric' | 'date' | 'timestamptz' | 'boolean' | 'json';

const NUMERIC = new Set(['int', 'decimal', 'money', 'percent']);
const TEXTUAL = new Set([
  'text',
  'textarea',
  'richtext',
  'email',
  'phone',
  'url',
  'select',
  'nid',
  'lookup',
  'file',
  'image',
  'signature',
  'time',
]);

export function cfValueKind(fieldType: string): CfValueKind {
  if (NUMERIC.has(fieldType)) return 'numeric';
  if (fieldType === 'date') return 'date';
  if (fieldType === 'datetime') return 'timestamptz';
  if (fieldType === 'boolean') return 'boolean';
  if (TEXTUAL.has(fieldType)) return 'text';
  return 'json';
}

/** Custom field keys (same rule as the repository's cf keys). */
export const CF_FIELD_KEY = /^[a-z][a-z0-9_]{0,62}$/;

/**
 * Raw SQL text of the typed expression for `cf.<key>` — used inside CREATE INDEX (DDL can't
 * take parameters). `key` must match CF_FIELD_KEY; `alias` is an already-safe table alias.
 */
export function cfExpressionText(key: string, fieldType: string, alias?: string): string {
  if (!CF_FIELD_KEY.test(key)) throw new Error(`Invalid custom field key "${key}"`);
  const column = alias ? `${alias}."cf"` : '"cf"';
  const text = `(${column}->>'${key}')`;
  switch (cfValueKind(fieldType)) {
    case 'numeric':
      return `nexus_cf_numeric${text}`;
    case 'date':
      return `nexus_cf_date${text}`;
    case 'timestamptz':
      return `nexus_cf_timestamptz${text}`;
    case 'boolean':
      return `(${text})::boolean`;
    case 'json':
      return `(${column}->'${key}')`;
    default:
      return text;
  }
}

/** The same expression as a drizzle SQL fragment (for queries). */
export function cfExpression(key: string, fieldType: string, alias?: string): SQL {
  return sql.raw(cfExpressionText(key, fieldType, alias));
}
