import { describe, expect, it } from 'vitest';

import { consoleNav } from '../src/features/shell/nav';
import { loginUrl, safeNext } from '../src/lib/safe-next';

describe('safeNext', () => {
  it('keeps paths inside the console only', () => {
    expect(safeNext('/security')).toBe('/security');
    for (const bad of [
      '//evil.test',
      'https://evil.test',
      '/\\evil',
      '/login',
      '/enroll',
      '/cp/v1/auth/me',
      '/x\u0000',
    ]) {
      expect(safeNext(bad), bad).toBe('/');
    }
    expect(loginUrl('/security', true)).toBe('/login?expired=1&next=%2Fsecurity');
    expect(loginUrl('/')).toBe('/login');
  });
});

describe('consoleNav', () => {
  it('shows areas only to holders of their permission key', () => {
    const ids = (keys: string[]) =>
      consoleNav((k) => keys.includes(k)).flatMap((g) => g.items.map((i) => i.id));
    expect(ids(['cp.client.read'])).toEqual(['overview', 'clients', 'security']);
    expect(ids(['cp.client.read', 'cp.catalog.read', 'cp.monitoring.read'])).toEqual([
      'overview',
      'clients',
      'catalog',
      'monitoring',
      'alerts',
      'security',
    ]);
    expect(ids(['cp.release.read'])).toEqual(['overview', 'releases', 'security']);
  });

  it('shows the overview and account security to every signed-in vendor user', () => {
    expect(consoleNav(() => false).flatMap((g) => g.items.map((i) => i.id))).toEqual([
      'overview',
      'security',
    ]);
  });
});
