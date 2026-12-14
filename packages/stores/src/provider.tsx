'use client';
// <StoresProvider> + selector hooks (docs/11 §3.4). Stores are created per provider mount,
// never as module singletons, so nothing leaks between server requests (SSR-safe).
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { useStore } from 'zustand';

import { createGridStore, type GridState, type GridStore } from './grid.store.js';
import { createNavStore, type NavState, type NavStore } from './nav.store.js';
import {
  createPreferencesStore,
  type PreferencesState,
  type PreferencesStore,
} from './preferences.store.js';
import type { Preferences } from './preferences-cookie.js';
import { createProjectsStore, type ProjectsState, type ProjectsStore } from './projects.store.js';
import { createSessionStore, type SessionState, type SessionStore } from './session.store.js';
import { createUiStore, type UiState, type UiStore } from './ui.store.js';

export interface Stores {
  session: SessionStore;
  preferences: PreferencesStore;
  ui: UiStore;
  grid: GridStore;
  nav: NavStore;
  projects: ProjectsStore;
}

const StoresContext = createContext<Stores | null>(null);
StoresContext.displayName = 'StoresContext';

export interface StoresProviderProps {
  /** Read on the server from the `nexus_prefs` cookie (`parsePreferences`). */
  initialPreferences?: Partial<Preferences>;
  /** Tests inject pre-built stores. */
  stores?: Stores;
  children: ReactNode;
}

export function createStores(initialPreferences?: Partial<Preferences>): Stores {
  return {
    session: createSessionStore(),
    preferences: createPreferencesStore(initialPreferences),
    ui: createUiStore(),
    grid: createGridStore(),
    nav: createNavStore(),
    projects: createProjectsStore(),
  };
}

export function StoresProvider({ initialPreferences, stores, children }: StoresProviderProps) {
  const [value] = useState(() => stores ?? createStores(initialPreferences));
  return (
    <StoresContext.Provider value={value}>
      {/* Before the children: sibling effects run in order, so the tab's company is
          restored before any child's query fetches. */}
      <Hydrator stores={value} />
      {children}
    </StoresContext.Provider>
  );
}

/** Restores the persisted stores (tab's company, favorites/recent, recent projects) after mount. */
function Hydrator({ stores }: { stores: Stores }) {
  useEffect(() => {
    void stores.session.persist.rehydrate();
    void stores.nav.persist.rehydrate();
    void stores.projects.persist.rehydrate();
  }, [stores]);
  return null;
}

function useStores(hook: string): Stores {
  const stores = useContext(StoresContext);
  if (!stores) throw new Error(`${hook}() must be used inside <StoresProvider>`);
  return stores;
}

/**
 * False until this tab's saved company has been restored (and always false on the server
 * and during hydration, so the HTML matches). Lets the company switcher show a skeleton
 * instead of flashing the default company after a reload.
 */
export function useSessionHydrated(): boolean {
  const { session } = useStores('useSessionHydrated');
  return useSyncExternalStore(
    (onChange) => session.persist.onFinishHydration(onChange),
    () => session.persist.hasHydrated(),
    () => false,
  );
}

/**
 * False until this device's recent projects have been restored (always false on the server).
 * Pages that open on the user's last project wait for it instead of flashing the first one.
 */
export function useProjectsHydrated(): boolean {
  const { projects } = useStores('useProjectsHydrated');
  return useSyncExternalStore(
    (onChange) => projects.persist.onFinishHydration(onChange),
    () => projects.persist.hasHydrated(),
    () => false,
  );
}

/** The store objects themselves, for wiring outside render (getState/subscribe). */
export function useStoreApis(): Stores {
  return useStores('useStoreApis');
}

// A selector is required: components subscribe to the slice they render, nothing more.
export function useSessionStore<T>(selector: (state: SessionState) => T): T {
  return useStore(useStores('useSessionStore').session, selector);
}

export function usePreferencesStore<T>(selector: (state: PreferencesState) => T): T {
  return useStore(useStores('usePreferencesStore').preferences, selector);
}

export function useUiStore<T>(selector: (state: UiState) => T): T {
  return useStore(useStores('useUiStore').ui, selector);
}

export function useNavStore<T>(selector: (state: NavState) => T): T {
  return useStore(useStores('useNavStore').nav, selector);
}

export function useProjectsStore<T>(selector: (state: ProjectsState) => T): T {
  return useStore(useStores('useProjectsStore').projects, selector);
}

export function useGridStore<T>(selector: (state: GridState) => T): T {
  return useStore(useStores('useGridStore').grid, selector);
}
