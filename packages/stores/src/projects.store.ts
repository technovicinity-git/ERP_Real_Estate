// The projects a user opened last, per user and company (docs/14 §4: pages that work on one
// project at a time open on the user's last one). Kept per device in localStorage, like the nav
// store's recent items. Ids only — names and status come from the API.
import { z } from 'zod';
import { createJSONStorage, devtools, persist, type StateStorage } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';

import { devtoolsOptions, safeStorage } from './store-utils.js';

/** Recent projects kept per scope (the picker shows the first few). */
export const MAX_RECENT_PROJECTS = 5;
/** Scopes kept (user × company); the least recently used drops off. */
export const MAX_PROJECT_SCOPES = 20;
export const PROJECTS_STORAGE_KEY = 'nexus.projects';
const PROJECTS_STORAGE_VERSION = 1;

const Id = z.string().min(1).max(64);
const PersistedProjects = z.object({
  // Insertion order = use order (oldest first), so the cap drops the least recently used scope.
  recent: z.record(z.string().min(1).max(200), z.array(Id).max(MAX_RECENT_PROJECTS)),
});

export interface ProjectsState {
  /** scope ("<userId>:<companyId>") → project ids, newest first. */
  recent: Readonly<Record<string, readonly string[]>>;
  /** Marks a project as just used in a scope (moves it to the front). */
  markUsed: (scope: string, projectId: string) => void;
}

export interface ProjectsStoreOptions {
  /** Defaults to localStorage; tests inject their own. */
  storage?: StateStorage;
}

/** Stable empty value: selectors must not return a new array each call (re-render loop). */
const NONE: readonly string[] = Object.freeze([]);

export function createProjectsStore({ storage }: ProjectsStoreOptions = {}) {
  return createStore<ProjectsState>()(
    devtools(
      persist(
        (set, get) => ({
          recent: {},
          markUsed: (scope, projectId) => {
            const { recent } = get();
            const current = recent[scope] ?? NONE;
            if (current[0] === projectId) return;
            const next = [projectId, ...current.filter((id) => id !== projectId)].slice(
              0,
              MAX_RECENT_PROJECTS,
            );
            // Re-insert the scope last (most recently used), then keep the newest scopes.
            const others = Object.entries(recent).filter(([s]) => s !== scope);
            const kept = [...others, [scope, next] as const].slice(-MAX_PROJECT_SCOPES);
            set({ recent: Object.fromEntries(kept) }, false, 'projects/use');
          },
        }),
        {
          name: PROJECTS_STORAGE_KEY,
          version: PROJECTS_STORAGE_VERSION,
          storage: createJSONStorage(() => storage ?? safeStorage(() => window.localStorage)),
          partialize: ({ recent }) => ({ recent }),
          migrate: () => ({ recent: {} }),
          // Stored data is untrusted: anything that doesn't validate is ignored.
          merge: (persisted, current) => {
            const parsed = PersistedProjects.safeParse(persisted);
            return parsed.success ? { ...current, ...parsed.data } : current;
          },
          // Not on the server: <StoresProvider> rehydrates after mount (no hydration mismatch).
          skipHydration: true,
        },
      ),
      devtoolsOptions('projects'),
    ),
  );
}

export type ProjectsStore = ReturnType<typeof createProjectsStore>;

/** Recent project ids of a scope, newest first (stable reference while unchanged). */
export const selectRecentProjects =
  (scope: string | null) =>
  (s: ProjectsState): readonly string[] =>
    (scope ? s.recent[scope] : undefined) ?? NONE;
