/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';

import {
  createNavStore,
  MAX_CLOSED_GROUPS,
  MAX_FAVORITES,
  MAX_RECENT,
  NAV_STORAGE_KEY,
  type NavEntry,
  selectIsFavorite,
} from '../../src/nav.store.js';

afterEach(() => localStorage.clear());

const entry = (n: number | string, en = `Page ${n}`): NavEntry => ({
  href: `/p/${n}`,
  label: { en, bn: `পেজ ${n}` },
  icon: 'unit',
});

describe('favorites', () => {
  it('toggleFavorite pins (appended) and unpins', () => {
    const nav = createNavStore();
    expect(nav.getState().toggleFavorite(entry(1))).toBe(true);
    expect(nav.getState().toggleFavorite(entry(2))).toBe(true);
    expect(nav.getState().favorites.map((f) => f.href)).toEqual(['/p/1', '/p/2']);
    expect(selectIsFavorite('/p/1')(nav.getState())).toBe(true);
    expect(nav.getState().toggleFavorite(entry(1))).toBe(false);
    expect(nav.getState().favorites.map((f) => f.href)).toEqual(['/p/2']);
  });

  it(`keeps at most ${MAX_FAVORITES} (the oldest drops off)`, () => {
    const nav = createNavStore();
    for (let i = 0; i < MAX_FAVORITES + 3; i++) nav.getState().toggleFavorite(entry(i));
    const hrefs = nav.getState().favorites.map((f) => f.href);
    expect(hrefs).toHaveLength(MAX_FAVORITES);
    expect(hrefs[0]).toBe('/p/3');
  });

  it('removeFavorite + restoreFavorite (Undo) puts it back in place', () => {
    const nav = createNavStore();
    [1, 2, 3].forEach((n) => nav.getState().toggleFavorite(entry(n)));
    const removed = nav.getState().removeFavorite('/p/2');
    expect(removed).toEqual({ entry: entry(2), index: 1 });
    expect(nav.getState().removeFavorite('/nope')).toBeNull();
    nav.getState().restoreFavorite(removed!.entry, removed!.index);
    expect(nav.getState().favorites.map((f) => f.href)).toEqual(['/p/1', '/p/2', '/p/3']);
    // Restoring twice never duplicates.
    nav.getState().restoreFavorite(removed!.entry, removed!.index);
    expect(nav.getState().favorites).toHaveLength(3);
  });
});

describe('recent', () => {
  it('newest first, de-duplicated by href', () => {
    const nav = createNavStore();
    [1, 2, 3, 2].forEach((n) => nav.getState().addRecent(entry(n)));
    expect(nav.getState().recent.map((r) => r.href)).toEqual(['/p/2', '/p/3', '/p/1']);
  });

  it(`keeps at most ${MAX_RECENT}`, () => {
    const nav = createNavStore();
    for (let i = 0; i < MAX_RECENT + 5; i++) nav.getState().addRecent(entry(i));
    expect(nav.getState().recent).toHaveLength(MAX_RECENT);
    expect(nav.getState().recent[0]!.href).toBe(`/p/${MAX_RECENT + 4}`);
  });

  it('re-visiting the newest entry changes nothing (no re-render storm)', () => {
    const nav = createNavStore();
    nav.getState().addRecent(entry(1));
    let notified = 0;
    nav.subscribe(() => notified++);
    nav.getState().addRecent(entry(1));
    expect(notified).toBe(0);
  });

  it('clearRecent returns the list for Undo; restoreRecent brings it back', () => {
    const nav = createNavStore();
    [1, 2].forEach((n) => nav.getState().addRecent(entry(n)));
    const cleared = nav.getState().clearRecent();
    expect(nav.getState().recent).toEqual([]);
    nav.getState().restoreRecent(cleared);
    expect(nav.getState().recent.map((r) => r.href)).toEqual(['/p/2', '/p/1']);
  });
});

describe('persistence (localStorage, per device)', () => {
  it('saves favorites and recent, and restores them after rehydrate()', async () => {
    const nav = createNavStore();
    nav.getState().toggleFavorite(entry(1));
    nav.getState().addRecent(entry(2));
    const reloaded = createNavStore();
    expect(reloaded.getState().favorites).toEqual([]); // not before hydration
    await reloaded.persist.rehydrate();
    expect(reloaded.getState().favorites).toEqual([entry(1)]);
    expect(reloaded.getState().recent).toEqual([entry(2)]);
  });

  it.each([
    ['corrupt JSON', '{nope'],
    [
      'an external link',
      JSON.stringify({
        state: { favorites: [{ href: 'https://evil.test', label: { en: 'x' } }], recent: [] },
        version: 1,
      }),
    ],
    [
      'a protocol-relative link',
      JSON.stringify({
        state: { favorites: [{ href: '//evil.test', label: { en: 'x' } }], recent: [] },
        version: 1,
      }),
    ],
    [
      'a missing label',
      JSON.stringify({ state: { favorites: [{ href: '/a' }], recent: [] }, version: 1 }),
    ],
    [
      'an old version',
      JSON.stringify({ state: { favorites: [entry(1)], recent: [] }, version: 0 }),
    ],
  ])('ignores %s in storage', async (_label, raw) => {
    localStorage.setItem(NAV_STORAGE_KEY, raw);
    const nav = createNavStore();
    await nav.persist.rehydrate();
    expect(nav.getState().favorites).toEqual([]);
    nav.getState().toggleFavorite(entry(9));
    expect(nav.getState().favorites).toHaveLength(1);
  });
});

describe('sidebar groups', () => {
  it('toggles a group closed and open again, and keeps the choice after a reload', async () => {
    const nav = createNavStore();
    nav.getState().toggleGroup('recent');
    nav.getState().toggleGroup('real_estate');
    nav.getState().toggleGroup('recent');
    expect(nav.getState().closedGroups).toEqual(['real_estate']);
    const reloaded = createNavStore();
    await reloaded.persist.rehydrate();
    expect(reloaded.getState().closedGroups).toEqual(['real_estate']);
  });

  it('reads data saved before groups could close (no closedGroups) and caps the list', async () => {
    localStorage.setItem(
      NAV_STORAGE_KEY,
      JSON.stringify({ state: { favorites: [entry(1)], recent: [] }, version: 1 }),
    );
    const nav = createNavStore();
    await nav.persist.rehydrate();
    expect(nav.getState().favorites).toEqual([entry(1)]);
    expect(nav.getState().closedGroups).toEqual([]);
    for (let i = 0; i <= MAX_CLOSED_GROUPS; i += 1) nav.getState().toggleGroup(`g${i}`);
    expect(nav.getState().closedGroups).toHaveLength(MAX_CLOSED_GROUPS);
    expect(nav.getState().closedGroups[0]).toBe('g1');
  });
});
