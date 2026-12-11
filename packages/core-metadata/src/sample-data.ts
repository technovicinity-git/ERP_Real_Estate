// Sample records (docs/04 §3.1 (4, 9, 10), P3-09/P3-11). Studio never reads client production
// data: previews (forms, print templates, reports) run on deterministic sample values made from
// the field definitions. Same seed → same records, so previews and tests are stable.
// Money and decimals are strings (exact, AGENTS rule 5).
import type { EntityDefinition, FieldDefinition } from './entity.js';

/** Small deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = ['Shamim Ahmed', 'Rupa Akter', 'Kamal Hossain', 'Nasrin Sultana', 'Tanvir Rahman'];
const WORDS = ['Green View', 'Lake Side', 'Hill Top', 'River Bank', 'Sky Garden'];

/** A UUID-shaped id made from numbers (not random: stable across runs). */
export function sampleId(entity: string, index: number): string {
  let h = 2166136261;
  for (const c of `${entity}:${index}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const hex = (h.toString(16).padStart(8, '0') + index.toString(16).padStart(4, '0')).slice(0, 12);
  return `00000000-0000-4000-8000-${hex}`;
}

function sampleValue(
  field: FieldDefinition,
  index: number,
  next: () => number,
  entity: EntityDefinition,
): unknown {
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  switch (field.type) {
    case 'text':
      return field.key === entity.titleField || field.key.includes('name')
        ? pick(NAMES)
        : `${pick(WORDS)} ${index + 1}`;
    case 'textarea':
    case 'richtext':
      return `${pick(WORDS)} — sample note ${index + 1}`;
    case 'email':
      return `user${index + 1}@example.com`;
    case 'phone':
      return `01711${String(100000 + index * 7919).slice(-6)}`;
    case 'url':
      return `https://example.com/${index + 1}`;
    case 'nid':
      return String(1990000000000 + index * 104729);
    case 'int':
      return Math.floor(next() * 100) + 1;
    case 'decimal':
      return (Math.floor(next() * 100000) / 100).toFixed(2);
    case 'percent':
      return (Math.floor(next() * 10000) / 100).toFixed(2);
    case 'money':
      return `${Math.floor(next() * 500000) * 100 + 10000}.00`;
    case 'date':
      return `2026-${String((index % 12) + 1).padStart(2, '0')}-${String((index % 27) + 1).padStart(2, '0')}`;
    case 'datetime':
      return `2026-${String((index % 12) + 1).padStart(2, '0')}-15T04:30:00.000Z`;
    case 'time':
      return '10:30';
    case 'boolean':
      return index % 2 === 0;
    case 'select':
      return field.options?.length ? field.options[index % field.options.length]!.value : null;
    case 'multiselect':
      return field.options?.length ? [field.options[index % field.options.length]!.value] : [];
    case 'lookup':
      return field.lookup ? sampleId(field.lookup.entity, index % 3) : null;
    default:
      return null;
  }
}

/**
 * `count` sample records of an entity. Lookups point at `sampleId(target, 0..2)`, so joined
 * samples of the target entity (made with the same function) line up.
 */
export function sampleRecords(
  entity: EntityDefinition,
  count: number,
  seed = 1,
): Record<string, unknown>[] {
  const next = rng(seed + entity.key.length * 31);
  return Array.from({ length: count }, (_, index) => {
    const record: Record<string, unknown> = { id: sampleId(entity.key, index), version: 1 };
    for (const f of entity.fields) {
      const value = sampleValue(f, index, next, entity);
      if (value !== null) record[f.key] = value;
    }
    record['created_at'] = `2026-11-${String((index % 28) + 1).padStart(2, '0')}T06:00:00.000Z`;
    return record;
  });
}
