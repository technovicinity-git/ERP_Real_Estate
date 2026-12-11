import type { CatalogPermission } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';

import {
  changeCount,
  filterCatalog,
  fromGrants,
  rowScope,
  setLimit,
  setMany,
  setRowScope,
  splitActions,
  toggle,
  toGrants,
} from '../src/features/admin/matrix-model';

const perm = (key: string, extra: Partial<CatalogPermission> = {}): CatalogPermission => ({
  key,
  action: key.slice(key.lastIndexOf('.') + 1),
  label: { en: key, bn: key },
  risk: 'low',
  supportsScope: true,
  supportsLimit: false,
  portal: false,
  ...extra,
});

const read = perm('re.unit.read');
const block = perm('re.unit.block', { risk: 'medium' });
const approve = perm('re.booking.approve', { supportsLimit: true });
const menu = perm('menu.re.units', { supportsScope: false });
const portal = perm('gh.portal.account.read', { portal: true });

describe('matrix model', () => {
  it('round-trips grants (sorted), keeping conditions and time windows untouched', () => {
    const grants = [
      { key: 're.unit.read', scope: 'project' as const, amountLimit: null },
      {
        key: 'acc.voucher.post',
        scope: 'company' as const,
        amountLimit: '5000.00',
        timeWindow: { weekdays: [1] },
      },
    ];
    expect(toGrants(fromGrants(grants))).toEqual([grants[1], grants[0]]);
  });

  it('ticking picks the right scope: row scope, company, self for portal, all for scope-less', () => {
    let s = toggle(new Map(), read, true, null);
    expect(s.get('re.unit.read')?.scope).toBe('company');
    s = toggle(s, block, true, 'project');
    expect(s.get('re.unit.block')?.scope).toBe('project');
    s = toggle(s, portal, true, 'company');
    expect(s.get(portal.key)?.scope).toBe('self');
    s = toggle(s, menu, true, 'own');
    expect(s.get(menu.key)?.scope).toBe('all');
    expect(toggle(s, read, false, null).has('re.unit.read')).toBe(false);
  });

  it('row scope applies to ticked staff actions only; mixed rows have no row scope', () => {
    let s = setMany(new Map(), [read, block, portal], true);
    s = setRowScope(s, [read, block, portal], 'team');
    expect(s.get(read.key)?.scope).toBe('team');
    expect(s.get(portal.key)?.scope).toBe('self');
    expect(rowScope(s, [read, block])).toBe('team');
    s = new Map(s).set(block.key, { scope: 'own', amountLimit: null });
    expect(rowScope(s, [read, block])).toBeNull();
  });

  it('limits: set, clear with empty input; only on ticked keys', () => {
    let s = toggle(new Map(), approve, true, null);
    s = setLimit(s, approve.key, '200000.00');
    expect(s.get(approve.key)?.amountLimit).toBe('200000.00');
    s = setLimit(s, approve.key, '');
    expect(s.get(approve.key)?.amountLimit).toBeNull();
    expect(setLimit(s, 'not.ticked.key', '1')).toBe(s);
  });

  it('counts changed keys: added, removed, scope or limit changed', () => {
    const saved = fromGrants([
      { key: 'a.b.read', scope: 'company', amountLimit: null },
      { key: 'a.b.approve', scope: 'company', amountLimit: '10.00' },
    ]);
    let s = new Map(saved);
    expect(changeCount(saved, s)).toBe(0);
    s.delete('a.b.read');
    s.set('a.b.create', { scope: 'company', amountLimit: null });
    s = setLimit(s, 'a.b.approve', '20.00') as Map<string, never>;
    expect(changeCount(saved, s)).toBe(3);
  });

  it('splits standard columns from other actions', () => {
    const { standard, other } = splitActions([read, block, approve]);
    expect([...standard.keys()]).toEqual(['read', 'approve']);
    expect(other.map((p) => p.key)).toEqual(['re.unit.block']);
  });

  it('search matches keys and labels in English or Bangla', () => {
    const catalog = {
      modules: [
        {
          key: 'real_estate',
          label: { en: 'Real estate' },
          entities: [
            { key: 're.unit', label: { en: 'units', bn: 'ইউনিট' }, permissions: [read, block] },
            { key: 're.booking', label: { en: 'bookings', bn: 'বুকিং' }, permissions: [approve] },
          ],
          resources: [menu],
        },
      ],
      fieldEntities: [],
    };
    expect(filterCatalog(catalog, 'ইউনিট')[0]?.entities.map((e) => e.key)).toEqual(['re.unit']);
    expect(filterCatalog(catalog, 'approve')[0]?.entities.map((e) => e.key)).toEqual([
      're.booking',
    ]);
    expect(filterCatalog(catalog, 'menu.re')[0]?.resources).toHaveLength(1);
    expect(filterCatalog(catalog, 'zzz')).toEqual([]);
    expect(filterCatalog(catalog, '  ')).toBe(catalog.modules);
  });
});
