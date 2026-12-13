// Row selection per data grid (docs/11 §3.4). Holds row ids only — never row data, which
// belongs to TanStack Query. Column layout is per-user server state (saved views), not here.
import { devtools } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';

import { devtoolsOptions } from './store-utils.js';

export interface GridState {
  /** gridId → selected row ids (in selection order). */
  selection: Readonly<Record<string, readonly string[]>>;
  toggleRow: (gridId: string, rowId: string) => void;
  /** Replaces the selection, e.g. "select all on this page". Duplicates are dropped. */
  setSelection: (gridId: string, rowIds: readonly string[]) => void;
  clearSelection: (gridId: string) => void;
  /** Clears every grid (company switch, logout). */
  clearAll: () => void;
}

/** Stable empty value: selectors must not return a new array each call (re-render loop). */
const NONE: readonly string[] = Object.freeze([]);

export function createGridStore() {
  return createStore<GridState>()(
    devtools(
      (set) => ({
        selection: {},
        toggleRow: (gridId, rowId) =>
          set(
            (s) => {
              const current = s.selection[gridId] ?? NONE;
              const next = current.includes(rowId)
                ? current.filter((id) => id !== rowId)
                : [...current, rowId];
              return { selection: withGrid(s.selection, gridId, next) };
            },
            false,
            'grid/toggleRow',
          ),
        setSelection: (gridId, rowIds) =>
          set(
            (s) => ({ selection: withGrid(s.selection, gridId, [...new Set(rowIds)]) }),
            false,
            'grid/setSelection',
          ),
        clearSelection: (gridId) =>
          set(
            (s) => ({ selection: withGrid(s.selection, gridId, NONE) }),
            false,
            'grid/clearSelection',
          ),
        clearAll: () => set({ selection: {} }, false, 'grid/clearAll'),
      }),
      devtoolsOptions('grid'),
    ),
  );
}

/** Empty selections are removed so the map doesn't grow with every grid ever opened. */
function withGrid(
  selection: GridState['selection'],
  gridId: string,
  ids: readonly string[],
): GridState['selection'] {
  const next: Record<string, readonly string[]> = { ...selection };
  if (ids.length) next[gridId] = ids;
  else delete next[gridId];
  return next;
}

/** Selected ids of one grid (stable reference while unchanged). */
export const selectSelectedIds =
  (gridId: string) =>
  (s: GridState): readonly string[] =>
    s.selection[gridId] ?? NONE;

export const selectIsSelected =
  (gridId: string, rowId: string) =>
  (s: GridState): boolean =>
    (s.selection[gridId] ?? NONE).includes(rowId);

export type GridStore = ReturnType<typeof createGridStore>;
