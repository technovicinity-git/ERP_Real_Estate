// Favorites and recent items (14 §3.1), kept per device in localStorage until a server-side
// user-preference API exists (then this store's storage changes, not its API). They are
// links the user chose — href + label + icon name — never API data.
import { z } from 'zod';
import { createJSONStorage, devtools, persist, type StateStorage } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';

import { devtoolsOptions, safeStorage } from './store-utils.js';

/** Same shape as metadata `I18nText`: English required, Bangla optional. */
const LabelSchema = z.object({ en: z.string().min(1), bn: z.string().min(1).optional() });

export const NavEntrySchema = z.object({
  /** In-app path only: "/real-estate/units". */
  href: z.string().regex(/^\/(?!\/)[^\s]*$/),
  label: LabelSchema,
  icon: z.string().min(1).optional(),
});
export type NavEntry = z.infer<typeof NavEntrySchema>;

export const MAX_FAVORITES = 20;
export const MAX_RECENT = 10;
/** Sidebar groups the user closed (ids like "recent", "real_estate"). */
export const MAX_CLOSED_GROUPS = 50;

export interface NavState {
  favorites: readonly NavEntry[];
  /** Newest first. */
  recent: readonly NavEntry[];
  /** Pins, or unpins if already pinned. Returns true when it is now a favorite. */
  toggleFavorite: (entry: NavEntry) => boolean;
  /** Returns the removed entry and its position (for Undo), or null. */
  removeFavorite: (href: string) => { entry: NavEntry; index: number } | null;
  /** Undo of removeFavorite: puts it back where it was. */
  restoreFavorite: (entry: NavEntry, index: number) => void;
  addRecent: (entry: NavEntry) => void;
  /** Returns the cleared list (for Undo). */
  clearRecent: () => readonly NavEntry[];
  restoreRecent: (entries: readonly NavEntry[]) => void;
  /** Sidebar groups shown closed (only their heading); every other group is open. */
  closedGroups: readonly string[];
  /** Opens a closed group or closes an open one. */
  toggleGroup: (id: string) => void;
}

export const NAV_STORAGE_KEY = 'nexus.nav';
const NAV_STORAGE_VERSION = 1;

const PersistedNav = z.object({
  favorites: z.array(NavEntrySchema).max(MAX_FAVORITES),
  recent: z.array(NavEntrySchema).max(MAX_RECENT),
  // Absent in data saved before groups could be closed.
  closedGroups: z.array(z.string().min(1).max(100)).max(MAX_CLOSED_GROUPS).default([]),
});

export interface NavStoreOptions {
  /** Defaults to localStorage (shared by this device's tabs); tests inject their own. */
  storage?: StateStorage;
}

export function createNavStore({ storage }: NavStoreOptions = {}) {
  return createStore<NavState>()(
    devtools(
      persist(
        (set, get) => ({
          favorites: [],
          recent: [],
          closedGroups: [],
          toggleFavorite: (entry) => {
            const { favorites } = get();
            if (favorites.some((f) => f.href === entry.href)) {
              set(
                { favorites: favorites.filter((f) => f.href !== entry.href) },
                false,
                'nav/unpin',
              );
              return false;
            }
            // Newest pin goes last (a stable list); the oldest drops off beyond the cap.
            set({ favorites: [...favorites, entry].slice(-MAX_FAVORITES) }, false, 'nav/pin');
            return true;
          },
          removeFavorite: (href) => {
            const { favorites } = get();
            const index = favorites.findIndex((f) => f.href === href);
            const entry = favorites[index];
            if (!entry) return null;
            set({ favorites: favorites.filter((f) => f.href !== href) }, false, 'nav/unpin');
            return { entry, index };
          },
          restoreFavorite: (entry, index) => {
            const rest = get().favorites.filter((f) => f.href !== entry.href);
            const at = Math.min(Math.max(index, 0), rest.length);
            set(
              {
                favorites: [...rest.slice(0, at), entry, ...rest.slice(at)].slice(0, MAX_FAVORITES),
              },
              false,
              'nav/restoreFavorite',
            );
          },
          addRecent: (entry) => {
            const { recent } = get();
            if (recent[0]?.href === entry.href && recent[0].label.en === entry.label.en) return;
            set(
              {
                recent: [entry, ...recent.filter((r) => r.href !== entry.href)].slice(
                  0,
                  MAX_RECENT,
                ),
              },
              false,
              'nav/addRecent',
            );
          },
          clearRecent: () => {
            const { recent } = get();
            set({ recent: [] }, false, 'nav/clearRecent');
            return recent;
          },
          restoreRecent: (entries) =>
            set({ recent: entries.slice(0, MAX_RECENT) }, false, 'nav/restoreRecent'),
          toggleGroup: (id) => {
            const { closedGroups } = get();
            set(
              {
                closedGroups: closedGroups.includes(id)
                  ? closedGroups.filter((g) => g !== id)
                  : [...closedGroups, id].slice(-MAX_CLOSED_GROUPS),
              },
              false,
              'nav/toggleGroup',
            );
          },
        }),
        {
          name: NAV_STORAGE_KEY,
          version: NAV_STORAGE_VERSION,
          storage: createJSONStorage(() => storage ?? safeStorage(() => window.localStorage)),
          partialize: ({ favorites, recent, closedGroups }) => ({
            favorites,
            recent,
            closedGroups,
          }),
          migrate: () => ({ favorites: [], recent: [], closedGroups: [] }),
          // Stored data is untrusted: anything that doesn't validate is ignored.
          merge: (persisted, current) => {
            const parsed = PersistedNav.safeParse(persisted);
            return parsed.success ? { ...current, ...parsed.data } : current;
          },
          // Not on the server: <StoresProvider> rehydrates after mount (no hydration mismatch).
          skipHydration: true,
        },
      ),
      devtoolsOptions('nav'),
    ),
  );
}

export type NavStore = ReturnType<typeof createNavStore>;

/** Is this href pinned? (stable boolean selector) */
export const selectIsFavorite =
  (href: string) =>
  (s: NavState): boolean =>
    s.favorites.some((f) => f.href === href);
