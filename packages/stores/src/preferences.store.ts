// Display preferences of this user on this device (docs/11 §3.4, 14 §2.3): density and the
// collapsed sidebar. Persisted in the `nexus_prefs` cookie so the server renders them on
// first paint. (Theme stays with next-themes, which has its own no-flash script.)
import { devtools } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';

import {
  DEFAULT_PREFERENCES,
  type Density,
  type Preferences,
  PREFERENCES_COOKIE,
  PreferencesSchema,
  serializePreferences,
} from './preferences-cookie.js';
import { devtoolsOptions } from './store-utils.js';

export interface PreferencesState extends Preferences {
  setDensity: (density: Density) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  /** Remember that this device has shown the release's "What's new" (P9-13). */
  setSeenVersion: (version: string) => void;
}

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/** Default side effect: remember in the cookie and apply density to <html> immediately. */
export function applyPreferences(preferences: Preferences): void {
  if (typeof document === 'undefined') return;
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${PREFERENCES_COOKIE}=${serializePreferences(preferences)}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax${secure}`;
  document.documentElement.dataset['density'] = preferences.density;
}

export interface PreferencesStoreOptions {
  /** Called after every change; defaults to {@link applyPreferences}. */
  onChange?: (preferences: Preferences) => void;
}

export function createPreferencesStore(
  initial: Partial<Preferences> = {},
  { onChange = applyPreferences }: PreferencesStoreOptions = {},
) {
  const start = PreferencesSchema.parse({ ...DEFAULT_PREFERENCES, ...initial });
  const store = createStore<PreferencesState>()(
    devtools(
      (set) => ({
        ...start,
        setDensity: (density) => set({ density }, false, 'preferences/setDensity'),
        setSidebarCollapsed: (sidebarCollapsed) =>
          set({ sidebarCollapsed }, false, 'preferences/setSidebarCollapsed'),
        setSeenVersion: (seenVersion) => set({ seenVersion }, false, 'preferences/setSeenVersion'),
        toggleSidebar: () =>
          set(
            (s) => ({ sidebarCollapsed: !s.sidebarCollapsed }),
            false,
            'preferences/toggleSidebar',
          ),
      }),
      devtoolsOptions('preferences'),
    ),
  );
  store.subscribe((state, prev) => {
    if (
      state.density !== prev.density ||
      state.sidebarCollapsed !== prev.sidebarCollapsed ||
      state.seenVersion !== prev.seenVersion
    ) {
      onChange({
        density: state.density,
        sidebarCollapsed: state.sidebarCollapsed,
        seenVersion: state.seenVersion,
      });
    }
  });
  return store;
}

export type PreferencesStore = ReturnType<typeof createPreferencesStore>;
