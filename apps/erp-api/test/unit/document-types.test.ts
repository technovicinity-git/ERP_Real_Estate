// P1-09: every numbered document type the modules ship has a usable default series — its default
// format passes the engine's rules for its default reset, and prefixes don't collide.
import { validateFormat } from '@nexus/core-numbering';
import { describe, expect, it } from 'vitest';

import { createCatalog } from '../../src/rbac/catalog.js';

describe('shipped document types', () => {
  const types = createCatalog().documentTypes;

  it('exist for the modules that number documents', () => {
    expect(types.map((d) => d.key)).toEqual(
      expect.arrayContaining(['acc.journal', 're.money_receipt', 're.lease', 'gh.member']),
    );
  });

  it.each(types.map((d) => [d.key, d] as const))('%s: its default format is valid', (_, d) => {
    expect(
      validateFormat(d.defaultFormat, { resetPolicy: d.defaultReset, branchSpecific: false }),
    ).toEqual([]);
  });

  it('use distinct prefixes', () => {
    const prefixes = types.map((d) => d.prefix);
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });
});
