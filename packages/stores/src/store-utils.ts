// Small helpers shared by the store factories.
import type { StateStorage } from 'zustand/middleware';

/**
 * Redux DevTools only in development and only when the extension is installed — the
 * middleware otherwise logs a warning on every page load.
 */
export function devtoolsOptions(name: string) {
  const enabled =
    process.env['NODE_ENV'] !== 'production' &&
    typeof window !== 'undefined' &&
    '__REDUX_DEVTOOLS_EXTENSION__' in window;
  return { name: `nexus/${name}`, enabled };
}

/**
 * Web storage that never throws (private mode, quota, blocked site data, server render):
 * reads return null and writes are skipped, so the store simply isn't persisted.
 */
export function safeStorage(getStorage: () => Storage): StateStorage {
  const storage = () => {
    try {
      return getStorage();
    } catch {
      return null;
    }
  };
  return {
    getItem: (key) => {
      try {
        return storage()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    setItem: (key, value) => {
      try {
        storage()?.setItem(key, value);
      } catch {
        // not persisted; the in-memory state still works
      }
    },
    removeItem: (key) => {
      try {
        storage()?.removeItem(key);
      } catch {
        // ignore
      }
    },
  };
}
