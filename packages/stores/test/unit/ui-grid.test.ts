import { describe, expect, it } from 'vitest';

import { createGridStore, selectIsSelected, selectSelectedIds } from '../../src/grid.store.js';
import { createUiStore } from '../../src/ui.store.js';

describe('ui store', () => {
  it('starts with everything closed', () => {
    expect(createUiStore().getState()).toMatchObject({
      mobileNavOpen: false,
      commandPaletteOpen: false,
      shortcutsOpen: false,
    });
  });

  it('mobile nav opens and closes', () => {
    const ui = createUiStore();
    ui.getState().setMobileNavOpen(true);
    expect(ui.getState().mobileNavOpen).toBe(true);
    ui.getState().setMobileNavOpen(false);
    expect(ui.getState().mobileNavOpen).toBe(false);
  });

  it('only one modal at a time: palette and shortcuts sheet close each other', () => {
    const ui = createUiStore();
    ui.getState().setShortcutsOpen(true);
    ui.getState().setCommandPaletteOpen(true);
    expect(ui.getState()).toMatchObject({ commandPaletteOpen: true, shortcutsOpen: false });
    ui.getState().setShortcutsOpen(true);
    expect(ui.getState()).toMatchObject({ commandPaletteOpen: false, shortcutsOpen: true });
    ui.getState().toggleCommandPalette();
    expect(ui.getState()).toMatchObject({ commandPaletteOpen: true, shortcutsOpen: false });
    ui.getState().toggleCommandPalette();
    expect(ui.getState().commandPaletteOpen).toBe(false);
    ui.getState().setCommandPaletteOpen(false);
    expect(ui.getState().commandPaletteOpen).toBe(false);
  });

  it('closeAll closes every overlay', () => {
    const ui = createUiStore();
    ui.getState().setMobileNavOpen(true);
    ui.getState().setCommandPaletteOpen(true);
    ui.getState().closeAll();
    expect(ui.getState()).toMatchObject({
      mobileNavOpen: false,
      commandPaletteOpen: false,
      shortcutsOpen: false,
    });
  });
});

describe('grid store', () => {
  it('toggleRow adds and removes ids, per grid', () => {
    const grid = createGridStore();
    grid.getState().toggleRow('units', 'u1');
    grid.getState().toggleRow('units', 'u2');
    grid.getState().toggleRow('sales', 's1');
    grid.getState().toggleRow('units', 'u1');
    expect(selectSelectedIds('units')(grid.getState())).toEqual(['u2']);
    expect(selectSelectedIds('sales')(grid.getState())).toEqual(['s1']);
    expect(selectIsSelected('units', 'u2')(grid.getState())).toBe(true);
    expect(selectIsSelected('units', 'u1')(grid.getState())).toBe(false);
  });

  it('setSelection replaces (select all on page) and drops duplicates', () => {
    const grid = createGridStore();
    grid.getState().toggleRow('units', 'u9');
    grid.getState().setSelection('units', ['u1', 'u2', 'u1']);
    expect(selectSelectedIds('units')(grid.getState())).toEqual(['u1', 'u2']);
  });

  it('clearSelection clears one grid; clearAll clears every grid', () => {
    const grid = createGridStore();
    grid.getState().setSelection('units', ['u1']);
    grid.getState().setSelection('sales', ['s1']);
    grid.getState().clearSelection('units');
    expect(grid.getState().selection).toEqual({ sales: ['s1'] });
    grid.getState().clearAll();
    expect(grid.getState().selection).toEqual({});
  });

  it('an unknown or empty grid selects to one stable empty array (no re-render loop)', () => {
    const grid = createGridStore();
    const a = selectSelectedIds('nope')(grid.getState());
    grid.getState().toggleRow('units', 'u1');
    const b = selectSelectedIds('nope')(grid.getState());
    expect(a).toEqual([]);
    expect(a).toBe(b);
  });

  it('holds ids only — the state is plain strings', () => {
    const grid = createGridStore();
    grid.getState().setSelection('units', ['u1']);
    expect(JSON.parse(JSON.stringify(grid.getState().selection))).toEqual({ units: ['u1'] });
  });
});
