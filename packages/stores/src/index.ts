// @nexus/stores — client state only (docs/11 §3.4). Server data lives in TanStack Query.
export { bindCompanyScope, type CompanyChangeHandler } from './company-scope.js';
export {
  createGridStore,
  type GridState,
  type GridStore,
  selectIsSelected,
  selectSelectedIds,
} from './grid.store.js';
export {
  createNavStore,
  MAX_CLOSED_GROUPS,
  MAX_FAVORITES,
  MAX_RECENT,
  NAV_STORAGE_KEY,
  type NavEntry,
  NavEntrySchema,
  type NavState,
  type NavStore,
  type NavStoreOptions,
  selectIsFavorite,
} from './nav.store.js';
export {
  applyPreferences,
  createPreferencesStore,
  type PreferencesState,
  type PreferencesStore,
  type PreferencesStoreOptions,
} from './preferences.store.js';
export {
  DEFAULT_PREFERENCES,
  DENSITIES,
  type Density,
  parsePreferences,
  type Preferences,
  PREFERENCES_COOKIE,
  PreferencesSchema,
  serializePreferences,
} from './preferences-cookie.js';
export {
  createProjectsStore,
  MAX_PROJECT_SCOPES,
  MAX_RECENT_PROJECTS,
  PROJECTS_STORAGE_KEY,
  type ProjectsState,
  type ProjectsStore,
  type ProjectsStoreOptions,
  selectRecentProjects,
} from './projects.store.js';
export {
  createStores,
  type Stores,
  StoresProvider,
  type StoresProviderProps,
  useGridStore,
  useNavStore,
  usePreferencesStore,
  useProjectsHydrated,
  useProjectsStore,
  useSessionHydrated,
  useSessionStore,
  useStoreApis,
  useUiStore,
} from './provider.js';
export {
  createSessionStore,
  SESSION_STORAGE_KEY,
  type SessionState,
  type SessionStore,
  type SessionStoreOptions,
} from './session.store.js';
export { createUiStore, type UiState, type UiStore } from './ui.store.js';
