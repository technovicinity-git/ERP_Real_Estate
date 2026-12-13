// Field values (docs/03 §4, 07 §1, P2-07/P2-09): checks and normalizes a value per field type,
// and shapes stored values for output. ISOMORPHIC: the form renderer (browser) and the generic
// API (server, authoritative) run exactly this code, so a value the form accepts is accepted.
//   - money/decimal/percent: exact decimal STRINGS (money 2 places, half-up), never floats;
//   - int: whole numbers; dates `YYYY-MM-DD`; datetimes ISO; times `HH:MM[:SS]`;
//   - select/multiselect: declared options; lookups: UUIDs (existence checked by the service);
//   - text: length, pattern, e-mail/phone/url/NID formats.
import type { ErrorDetail } from '@nexus/contracts';
import { Decimal } from '@nexus/contracts';

import type { FieldDefinition } from './entity.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9][0-9 -]{5,19}$/;
const NID = /^(\d{10}|\d{13}|\d{17})$/;
const DECIMAL = /^-?\d{1,18}(\.\d+)?$/;

const SCALE: Record<string, number> = { money: 2, decimal: 4, percent: 4 };

export class FieldProblems {
  readonly details: ErrorDetail[] = [];
  add(path: string, code: string, message: string) {
    this.details.push({ path, code, message });
  }
  has(path: string) {
    return this.details.some((d) => d.path === path);
  }
  get any() {
    return this.details.length > 0;
  }
}

const isRealDate = (v: string) => {
  if (!DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/** The normalized value, or `undefined` after recording a problem. null clears the field. */
export function normalizeFieldValue(
  field: FieldDefinition,
  raw: unknown,
  path: string,
  problems: FieldProblems,
): unknown {
  if (raw === null || raw === '') return null;
  const fail = (code: string, message: string) => {
    problems.add(path, code, message);
    return undefined;
  };
  const v = field.validation;
  switch (field.type) {
    case 'text':
    case 'textarea':
    case 'richtext':
    case 'email':
    case 'phone':
    case 'url':
    case 'nid': {
      if (typeof raw !== 'string') return fail('invalid_type', 'Must be text');
      const text = field.type === 'richtext' || field.type === 'textarea' ? raw : raw.trim();
      const max = v?.maxLength ?? (field.type === 'richtext' ? 100_000 : 10_000);
      if (text.length > max) return fail('too_big', `At most ${max} characters`);
      if (v?.minLength !== undefined && text.length < v.minLength) {
        return fail('too_small', `At least ${v.minLength} characters`);
      }
      if (field.type === 'email' && !EMAIL.test(text))
        return fail('invalid_format', 'Not an e-mail address');
      if (field.type === 'phone' && !PHONE.test(text))
        return fail('invalid_format', 'Not a phone number');
      if (field.type === 'nid' && !NID.test(text))
        return fail('invalid_format', 'NID has 10, 13 or 17 digits');
      if (field.type === 'url') {
        try {
          const u = new URL(text);
          if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('scheme');
        } catch {
          return fail('invalid_format', 'Not a web address');
        }
      }
      if (v?.pattern) {
        let re: RegExp;
        try {
          // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- pattern from vendor-signed metadata (Studio only), validated at package build
          re = new RegExp(v.pattern, 'u');
        } catch {
          return fail('invalid_format', 'Invalid pattern in metadata');
        }
        if (!re.test(text)) return fail('invalid_format', 'Wrong format');
      }
      return text;
    }
    case 'int': {
      const n = typeof raw === 'string' && /^-?\d+$/.test(raw) ? Number(raw) : raw;
      if (typeof n !== 'number' || !Number.isSafeInteger(n))
        return fail('invalid_type', 'Must be a whole number');
      if (v?.min !== undefined && n < v.min) return fail('too_small', `At least ${v.min}`);
      if (v?.max !== undefined && n > v.max) return fail('too_big', `At most ${v.max}`);
      return n;
    }
    case 'decimal':
    case 'money':
    case 'percent': {
      // Strings are exact; plain numbers are accepted only when they print exactly.
      const text = typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : raw;
      if (typeof text !== 'string' || !DECIMAL.test(text.trim())) {
        return fail(
          'invalid_type',
          field.type === 'money' ? 'Must be an amount, e.g. "1250.50"' : 'Must be a number',
        );
      }
      const scale = field.precision ?? SCALE[field.type]!;
      const d = new Decimal(text.trim());
      if (d.decimalPlaces() > scale) return fail('too_precise', `At most ${scale} decimal places`);
      if (v?.min !== undefined && d.lt(v.min)) return fail('too_small', `At least ${v.min}`);
      if (v?.max !== undefined && d.gt(v.max)) return fail('too_big', `At most ${v.max}`);
      return d.toFixed(scale);
    }
    case 'date':
      return typeof raw === 'string' && isRealDate(raw)
        ? raw
        : fail('invalid_format', 'Must be a date (YYYY-MM-DD)');
    case 'datetime': {
      if (typeof raw !== 'string' || Number.isNaN(Date.parse(raw)) || !/T/.test(raw)) {
        return fail('invalid_format', 'Must be a date and time (ISO 8601)');
      }
      return new Date(raw).toISOString();
    }
    case 'time':
      return typeof raw === 'string' && TIME.test(raw)
        ? raw
        : fail('invalid_format', 'Must be a time (HH:MM)');
    case 'boolean':
      return typeof raw === 'boolean' ? raw : fail('invalid_type', 'Must be true or false');
    case 'select': {
      if (typeof raw !== 'string') return fail('invalid_type', 'Must be one of the options');
      if (field.options && !field.options.some((o) => o.value === raw)) {
        return fail('invalid_option', `"${raw}" is not an option`);
      }
      return raw;
    }
    case 'multiselect': {
      if (!Array.isArray(raw) || raw.some((x) => typeof x !== 'string'))
        return fail('invalid_type', 'Must be a list of options');
      const bad = (raw as string[]).filter(
        (x) => field.options && !field.options.some((o) => o.value === x),
      );
      if (bad.length) return fail('invalid_option', `Not options: ${bad.join(', ')}`);
      return [...new Set(raw as string[])];
    }
    case 'lookup':
    case 'file':
    case 'image':
    case 'signature':
      return typeof raw === 'string' && UUID.test(raw)
        ? raw.toLowerCase()
        : fail('invalid_type', 'Must be an id');
    case 'multilookup':
    case 'files': {
      if (!Array.isArray(raw) || raw.some((x) => typeof x !== 'string' || !UUID.test(x))) {
        return fail('invalid_type', 'Must be a list of ids');
      }
      return [...new Set((raw as string[]).map((x) => x.toLowerCase()))];
    }
    case 'geo': {
      const g = raw as { lat?: unknown; lng?: unknown };
      if (
        typeof g !== 'object' ||
        typeof g.lat !== 'number' ||
        typeof g.lng !== 'number' ||
        Math.abs(g.lat) > 90 ||
        Math.abs(g.lng) > 180
      ) {
        return fail('invalid_type', 'Must be {lat, lng}');
      }
      return { lat: g.lat, lng: g.lng };
    }
    case 'json': {
      const text = JSON.stringify(raw);
      if (text === undefined || text.length > 64_000)
        return fail('too_big', 'JSON value too large');
      return raw;
    }
    case 'formula':
    case 'rollup':
    case 'table':
      return fail('read_only', 'Computed by the system');
  }
}

/** A stored value as the API returns it (numeric strings keep their scale; int → number). */
export function outputFieldValue(field: FieldDefinition, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (field.type) {
    case 'int':
      return typeof value === 'string' ? Number(value) : value;
    case 'money':
    case 'decimal':
    case 'percent': {
      const scale = field.precision ?? SCALE[field.type]!;
      return new Decimal(value as string | number).toFixed(scale);
    }
    case 'date':
      // node-postgres parses DATE as LOCAL midnight: read the local parts back.
      return value instanceof Date
        ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
        : value;
    case 'datetime':
      return value instanceof Date ? value.toISOString() : value;
    default:
      return value;
  }
}

export const isEmptyValue = (v: unknown) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
