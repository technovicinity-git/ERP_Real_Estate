// Key formats shared by every metadata type (docs/03 §2, P2-01).
import { z } from 'zod';

const SEGMENT = '[a-z][a-z0-9_]*';

/** `real_estate.unit`, `x.site_visit` — module (or `x` for custom) + entity, snake_case. */
export const EntityKeySchema = z
  .string()
  .max(81)
  .regex(new RegExp(`^${SEGMENT}\\.${SEGMENT}$`), 'Use <module>.<entity>, e.g. "real_estate.unit"');

/** A field key: snake_case, ≤ 63 characters (a Postgres identifier / jsonb key). */
export const FieldKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,62}$/, 'Use snake_case, e.g. "rate_per_sft"');

/** Any other object key (`unit.default`, `booking.approval`, `mgmt.home`): dotted snake_case. */
export const ObjectKeySchema = z
  .string()
  .max(120)
  .regex(new RegExp(`^${SEGMENT}(\\.${SEGMENT})*$`), 'Use dotted snake_case, e.g. "unit.default"');

/** Registered code (hooks, components, coded actions): dotted, camel case allowed in the last part. */
export const CodeRefSchema = z
  .string()
  .max(120)
  .regex(
    /^[a-z][a-z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/,
    'Use <module>.<name>, e.g. "re.UnitPicker" or "real_estate.booking.confirm"',
  );

/** Base table: snake_case; custom tables must start with `x_` (03 §5.1 whitelist). */
export const TableNameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{1,40}$/, 'Use snake_case, 2–41 characters');
export const CUSTOM_TABLE_PREFIX = 'x_';

/** A field path inside an expression or column list: `status`, `customer.name`, `cf.facing`. */
export const FieldRefSchema = z
  .string()
  .max(130)
  .regex(
    new RegExp(`^${SEGMENT}(\\.${SEGMENT}){0,2}$`),
    'Use a field name like "status" or "customer.name"',
  );

/** Colour token or hex (`success`, `#22c55e`). */
export const ColorSchema = z
  .string()
  .regex(/^(#[0-9a-fA-F]{6}|[a-z][a-z-]{1,30})$/, 'Use a theme token or #rrggbb');

/** Adds an issue for every duplicate value of `keyOf` in a list. */
export function uniqueBy<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  ctx: z.RefinementCtx,
  path: (string | number)[],
  what: string,
): void {
  const seen = new Map<string, number>();
  items.forEach((item, index) => {
    const key = keyOf(item);
    if (seen.has(key)) {
      ctx.addIssue({
        code: 'custom',
        path: [...path, index],
        message: `Duplicate ${what} "${key}" (also at ${seen.get(key)})`,
      });
    } else seen.set(key, index);
  });
}
