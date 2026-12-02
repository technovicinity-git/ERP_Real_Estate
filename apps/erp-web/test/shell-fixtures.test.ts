// The shell fixture must look exactly like what /meta/bootstrap and /auth/me will send.
import { existsSync } from 'node:fs';
import path from 'node:path';

import { MenuSchema } from '@nexus/core-metadata';
import { isIconName } from '@nexus/icons/registry';
import { brandTokens } from '@nexus/ui';
import { describe, expect, it } from 'vitest';

import { SHELL_FIXTURE } from '../src/features/shell/fixtures';

describe('shell fixture', () => {
  it('conforms to the Menu schema', () => {
    expect(MenuSchema.parse(SHELL_FIXTURE.menu)).toEqual(SHELL_FIXTURE.menu);
  });

  it('uses only icons that exist in @nexus/icons', () => {
    const icons = SHELL_FIXTURE.menu.groups.flatMap((g) => g.items.map((i) => i.icon));
    expect(icons.filter((name) => !isIconName(name))).toEqual([]);
  });

  it('has Bangla for every label', () => {
    const labels = SHELL_FIXTURE.menu.groups.flatMap((g) => [
      g.label,
      ...g.items.map((i) => i.label),
    ]);
    expect(labels.filter((l) => !l.bn)).toEqual([]);
  });

  it('has unique companies and a default that is one of them', () => {
    const ids = SHELL_FIXTURE.companies.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(SHELL_FIXTURE.defaultCompanyId);
  });
});

describe('demo branding', () => {
  it('has a valid brand colour and a logo file in public/', () => {
    const { branding } = SHELL_FIXTURE;
    expect(brandTokens(branding.primaryColor!)).not.toBeNull();
    expect(branding.logoUrl).toMatch(/^\//);
    expect(existsSync(path.join(import.meta.dirname, '../public', branding.logoUrl!))).toBe(true);
  });
});
