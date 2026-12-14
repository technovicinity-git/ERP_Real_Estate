/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createPreferencesStore } from '../../src/preferences.store.js';
import {
  DEFAULT_PREFERENCES,
  parsePreferences,
  PREFERENCES_COOKIE,
  serializePreferences,
} from '../../src/preferences-cookie.js';

afterEach(() => {
  document.cookie = `${PREFERENCES_COOKIE}=; Max-Age=0; Path=/`;
  delete document.documentElement.dataset['density'];
});

const cookieValue = () =>
  document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${PREFERENCES_COOKIE}=`))
    ?.slice(PREFERENCES_COOKIE.length + 1);

describe('preferences store', () => {
  it('starts from the defaults, or from the server-read cookie values', () => {
    expect(createPreferencesStore().getState()).toMatchObject(DEFAULT_PREFERENCES);
    expect(createPreferencesStore({ density: 'compact' }).getState()).toMatchObject({
      density: 'compact',
      sidebarCollapsed: false,
    });
  });

  it('remembers the release whose notes were shown', () => {
    const store = createPreferencesStore();
    store.getState().setSeenVersion('1.1.0');
    expect(parsePreferences(cookieValue()).seenVersion).toBe('1.1.0');
  });

  it('setDensity / setSidebarCollapsed / toggleSidebar', () => {
    const store = createPreferencesStore();
    store.getState().setDensity('compact');
    store.getState().toggleSidebar();
    expect(store.getState()).toMatchObject({ density: 'compact', sidebarCollapsed: true });
    store.getState().toggleSidebar();
    store.getState().setSidebarCollapsed(true);
    expect(store.getState().sidebarCollapsed).toBe(true);
  });

  it('a change writes the cookie and applies data-density to <html> at once', () => {
    const store = createPreferencesStore();
    store.getState().setDensity('compact');
    expect(cookieValue()).toBe('density=compact&sidebar=0');
    expect(document.documentElement.dataset['density']).toBe('compact');
    store.getState().toggleSidebar();
    expect(parsePreferences(cookieValue())).toEqual({
      density: 'compact',
      sidebarCollapsed: true,
      seenVersion: null,
    });
  });

  it('only real changes trigger the side effect', () => {
    const onChange = vi.fn();
    const store = createPreferencesStore({}, { onChange });
    store.getState().setDensity('comfortable');
    expect(onChange).not.toHaveBeenCalled();
    store.getState().setDensity('compact');
    expect(onChange).toHaveBeenCalledWith({
      density: 'compact',
      sidebarCollapsed: false,
      seenVersion: null,
    });
  });
});

describe('preferences cookie', () => {
  it('round-trips', () => {
    for (const prefs of [
      { density: 'compact', sidebarCollapsed: true, seenVersion: null },
      { density: 'comfortable', sidebarCollapsed: false, seenVersion: '1.2.10' },
    ] as const)
      expect(parsePreferences(serializePreferences(prefs))).toEqual(prefs);
  });

  it.each([
    [undefined, DEFAULT_PREFERENCES],
    ['', DEFAULT_PREFERENCES],
    ['garbage;;', DEFAULT_PREFERENCES],
    ['density=huge&sidebar=yes', DEFAULT_PREFERENCES],
    ['density=compact', { density: 'compact', sidebarCollapsed: false, seenVersion: null }],
    ['sidebar=1', { density: 'comfortable', sidebarCollapsed: true, seenVersion: null }],
    ['seen=1.4.0', { ...DEFAULT_PREFERENCES, seenVersion: '1.4.0' }],
    ['seen=<script>', DEFAULT_PREFERENCES],
    // the framework may hand over the value URL-decoded or not — same result
    [
      'density%3Dcompact%26sidebar%3D1'.replace(/%3D/g, '=').replace(/%26/g, '&'),
      { density: 'compact', sidebarCollapsed: true, seenVersion: null },
    ],
  ])('parsePreferences(%j) falls back safely', (value, expected) => {
    expect(parsePreferences(value)).toEqual(expected);
  });

  it('uses only cookie-safe characters', () => {
    expect(
      serializePreferences({ density: 'compact', sidebarCollapsed: true, seenVersion: '1.0.0' }),
    ).toMatch(/^[A-Za-z0-9=&.]+$/);
  });
});
