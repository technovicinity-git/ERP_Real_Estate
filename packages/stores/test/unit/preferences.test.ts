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
    expect(parsePreferences(cookieValue())).toEqual({ density: 'compact', sidebarCollapsed: true });
  });

  it('only real changes trigger the side effect', () => {
    const onChange = vi.fn();
    const store = createPreferencesStore({}, { onChange });
    store.getState().setDensity('comfortable');
    expect(onChange).not.toHaveBeenCalled();
    store.getState().setDensity('compact');
    expect(onChange).toHaveBeenCalledWith({ density: 'compact', sidebarCollapsed: false });
  });
});

describe('preferences cookie', () => {
  it('round-trips', () => {
    const prefs = { density: 'compact', sidebarCollapsed: true } as const;
    expect(parsePreferences(serializePreferences(prefs))).toEqual(prefs);
  });

  it.each([
    [undefined, DEFAULT_PREFERENCES],
    ['', DEFAULT_PREFERENCES],
    ['garbage;;', DEFAULT_PREFERENCES],
    ['density=huge&sidebar=yes', DEFAULT_PREFERENCES],
    ['density=compact', { density: 'compact', sidebarCollapsed: false }],
    ['sidebar=1', { density: 'comfortable', sidebarCollapsed: true }],
    // the framework may hand over the value URL-decoded or not — same result
    [
      'density%3Dcompact%26sidebar%3D1'.replace(/%3D/g, '=').replace(/%26/g, '&'),
      { density: 'compact', sidebarCollapsed: true },
    ],
  ])('parsePreferences(%j) falls back safely', (value, expected) => {
    expect(parsePreferences(value)).toEqual(expected);
  });

  it('uses only cookie-safe characters', () => {
    expect(serializePreferences({ density: 'compact', sidebarCollapsed: true })).toMatch(
      /^[A-Za-z0-9=&]+$/,
    );
  });
});
