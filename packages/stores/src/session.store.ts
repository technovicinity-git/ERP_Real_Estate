// Session context of this browser tab: current company and branch (docs/11 §3.4).
// The language is NOT here: I18nProvider owns it (it loads the dictionary and the cookie).
// X-Company-Id is per request, so each tab keeps its own company (07 §1): persisted in
// sessionStorage, which survives a reload but is not shared with other tabs.
import { z } from 'zod';
import { createJSONStorage, devtools, persist, type StateStorage } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';

import { devtoolsOptions, safeStorage } from './store-utils.js';

export interface SessionState {
  companyId: string | null;
  branchId: string | null;
  /** Switches company; the branch belongs to a company, so it is cleared. Same id → no-op. */
  setCompany: (companyId: string) => void;
  setBranch: (branchId: string | null) => void;
  /** Back to the user's default company (e.g. on logout). */
  reset: () => void;
}

export const SESSION_STORAGE_KEY = 'nexus.session';
const SESSION_STORAGE_VERSION = 1;

const PersistedSession = z.object({
  companyId: z.string().min(1).nullable(),
  branchId: z.string().min(1).nullable(),
});

export interface SessionStoreOptions {
  /** Defaults to the tab's sessionStorage; tests inject their own. */
  storage?: StateStorage;
}

export function createSessionStore({ storage }: SessionStoreOptions = {}) {
  return createStore<SessionState>()(
    devtools(
      persist(
        (set, get) => ({
          companyId: null,
          branchId: null,
          setCompany: (companyId) => {
            if (get().companyId === companyId) return;
            set({ companyId, branchId: null }, false, 'session/setCompany');
          },
          setBranch: (branchId) => set({ branchId }, false, 'session/setBranch'),
          reset: () => set({ companyId: null, branchId: null }, false, 'session/reset'),
        }),
        {
          name: SESSION_STORAGE_KEY,
          version: SESSION_STORAGE_VERSION,
          storage: createJSONStorage(() => storage ?? safeStorage(() => window.sessionStorage)),
          partialize: ({ companyId, branchId }) => ({ companyId, branchId }),
          // Older/unknown versions are dropped rather than guessed at.
          migrate: () => ({ companyId: null, branchId: null }),
          // Stored data is untrusted: anything that doesn't validate is ignored.
          merge: (persisted, current) => {
            const parsed = PersistedSession.safeParse(persisted);
            return parsed.success ? { ...current, ...parsed.data } : current;
          },
          // The server has no sessionStorage: <StoresProvider> rehydrates after mount so the
          // first client render matches the server HTML.
          skipHydration: true,
        },
      ),
      devtoolsOptions('session'),
    ),
  );
}

export type SessionStore = ReturnType<typeof createSessionStore>;
