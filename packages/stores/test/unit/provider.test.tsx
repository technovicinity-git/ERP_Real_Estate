/** @vitest-environment jsdom */
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createStores,
  StoresProvider,
  useGridStore,
  usePreferencesStore,
  useSessionHydrated,
  useSessionStore,
  useStoreApis,
  useUiStore,
} from '../../src/provider.js';
import { SESSION_STORAGE_KEY } from '../../src/session.store.js';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

function Company({ label }: { label: string }) {
  const companyId = useSessionStore((s) => s.companyId);
  return <p data-testid={label}>{companyId ?? 'default'}</p>;
}

describe('StoresProvider', () => {
  it('each provider has its own stores (no module singleton → SSR-safe)', () => {
    const a = createStores();
    const b = createStores();
    render(
      <>
        <StoresProvider stores={a}>
          <Company label="a" />
        </StoresProvider>
        <StoresProvider stores={b}>
          <Company label="b" />
        </StoresProvider>
      </>,
    );
    act(() => a.session.getState().setCompany('co-a'));
    expect(screen.getByTestId('a').textContent).toBe('co-a');
    expect(screen.getByTestId('b').textContent).toBe('default');
  });

  it('applies the server-read preferences', () => {
    function Density() {
      return <p>{usePreferencesStore((s) => s.density)}</p>;
    }
    render(
      <StoresProvider initialPreferences={{ density: 'compact' }}>
        <Density />
      </StoresProvider>,
    );
    expect(screen.getByText('compact')).toBeTruthy();
  });

  it('restores the tab’s company after mount, before child effects run', () => {
    sessionStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({ state: { companyId: 'co-saved', branchId: null }, version: 1 }),
    );
    const seenInChildEffect: (string | null)[] = [];
    function Child() {
      const { session } = useStoreApis();
      useEffect(() => {
        seenInChildEffect.push(session.getState().companyId);
      }, [session]);
      return <Company label="c" />;
    }
    render(
      <StoresProvider>
        <Child />
      </StoresProvider>,
    );
    expect(seenInChildEffect[0]).toBe('co-saved');
    expect(screen.getByTestId('c').textContent).toBe('co-saved');
  });

  it('useSessionHydrated is false on first render, true once the tab’s company is restored', () => {
    const seen: boolean[] = [];
    function Probe() {
      seen.push(useSessionHydrated());
      return null;
    }
    render(
      <StoresProvider>
        <Probe />
      </StoresProvider>,
    );
    expect(seen[0]).toBe(false);
    expect(seen.at(-1)).toBe(true);
  });

  it('a selector re-renders only for its slice', () => {
    const stores = createStores();
    let renders = 0;
    function Palette() {
      renders++;
      return <p>{String(useUiStore((s) => s.commandPaletteOpen))}</p>;
    }
    render(
      <StoresProvider stores={stores}>
        <Palette />
      </StoresProvider>,
    );
    const before = renders;
    act(() => stores.ui.getState().setMobileNavOpen(true));
    act(() => stores.grid.getState().toggleRow('units', 'u1'));
    expect(renders).toBe(before);
    act(() => stores.ui.getState().setCommandPaletteOpen(true));
    expect(renders).toBe(before + 1);
  });

  it.each([
    ['useSessionStore', () => useSessionStore((s) => s.companyId)],
    ['usePreferencesStore', () => usePreferencesStore((s) => s.density)],
    ['useUiStore', () => useUiStore((s) => s.mobileNavOpen)],
    ['useGridStore', () => useGridStore((s) => s.selection)],
    ['useStoreApis', () => useStoreApis()],
    ['useSessionHydrated', () => useSessionHydrated()],
  ])('%s outside the provider throws a clear error', (name, hook) => {
    function Broken() {
      hook();
      return null;
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Broken />)).toThrow(`${name}() must be used inside <StoresProvider>`);
    spy.mockRestore();
  });
});
