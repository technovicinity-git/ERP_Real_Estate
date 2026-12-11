// Transient shell UI state (docs/11 §3.4): overlays and the mobile drawer. Not persisted.
import { devtools } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';

import { devtoolsOptions } from './store-utils.js';

export interface UiState {
  mobileNavOpen: boolean;
  commandPaletteOpen: boolean;
  shortcutsOpen: boolean;
  setMobileNavOpen: (open: boolean) => void;
  /** Opening the palette closes the shortcuts sheet (one modal at a time). */
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  setShortcutsOpen: (open: boolean) => void;
  /** Escape hatch for navigation: closes every overlay. */
  closeAll: () => void;
}

const CLOSED = { mobileNavOpen: false, commandPaletteOpen: false, shortcutsOpen: false };

export function createUiStore() {
  return createStore<UiState>()(
    devtools(
      (set) => ({
        ...CLOSED,
        setMobileNavOpen: (mobileNavOpen) => set({ mobileNavOpen }, false, 'ui/setMobileNavOpen'),
        setCommandPaletteOpen: (open) =>
          set(
            open
              ? { commandPaletteOpen: true, shortcutsOpen: false }
              : { commandPaletteOpen: false },
            false,
            'ui/setCommandPaletteOpen',
          ),
        toggleCommandPalette: () =>
          set(
            (s) =>
              s.commandPaletteOpen
                ? { commandPaletteOpen: false }
                : { commandPaletteOpen: true, shortcutsOpen: false },
            false,
            'ui/toggleCommandPalette',
          ),
        setShortcutsOpen: (open) =>
          set(
            open ? { shortcutsOpen: true, commandPaletteOpen: false } : { shortcutsOpen: false },
            false,
            'ui/setShortcutsOpen',
          ),
        closeAll: () => set(CLOSED, false, 'ui/closeAll'),
      }),
      devtoolsOptions('ui'),
    ),
  );
}

export type UiStore = ReturnType<typeof createUiStore>;
