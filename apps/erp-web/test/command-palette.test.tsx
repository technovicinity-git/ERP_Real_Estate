import { loadMessages } from '@nexus/i18n';
import { act, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CommandPalette } from '../src/features/shell/CommandPalette';
import { meFixture } from './fixtures/me';
import { makeWrapper } from './shell-support';

const push = vi.fn();
let pathname = '/';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
  usePathname: () => pathname,
}));

afterEach(() => {
  vi.clearAllMocks();
  pathname = '/';
  localStorage.clear();
});

async function openPalette(locale: 'en' | 'bn' = 'en', permissions?: string[]) {
  const messages = locale === 'bn' ? await loadMessages('bn') : undefined;
  const ctx = makeWrapper({
    locale,
    ...(messages ? { messages } : {}),
    ...(permissions ? { me: meFixture({ permissions }) } : {}),
  });
  render(<CommandPalette />, { wrapper: ctx.wrapper });
  act(() => ctx.stores.ui.getState().setCommandPaletteOpen(true));
  return ctx;
}

describe('CommandPalette', () => {
  it('is a named dialog listing pages and actions', async () => {
    await openPalette();
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Units' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Switch to Nexus Properties Ltd.' })).toBeTruthy();
    expect(screen.getByRole('option', { name: /Keyboard shortcuts/ })).toBeTruthy();
  });

  it('filters by typing and navigates with Enter, closing the palette', async () => {
    const { stores } = await openPalette();
    const user = userEvent.setup();
    await user.type(screen.getByRole('combobox', { name: 'Search pages and actions' }), 'units');
    expect(screen.queryByRole('option', { name: 'Bookings' })).toBeNull();
    await user.keyboard('{Enter}');
    expect(push).toHaveBeenCalledWith('/real-estate/units');
    expect(stores.ui.getState().commandPaletteOpen).toBe(false);
  });

  it('an English query finds Bangla labels in the Bangla UI', async () => {
    await openPalette('bn');
    const user = userEvent.setup();
    await user.type(screen.getByRole('combobox'), 'units');
    expect(screen.getByRole('option', { name: 'ইউনিট' })).toBeTruthy();
  });

  it('says so when nothing matches', async () => {
    await openPalette();
    await userEvent.setup().type(screen.getByRole('combobox'), 'zzzz');
    expect(screen.getByText('No results for “zzzz”')).toBeTruthy();
  });

  it('pins the current page and switches company', async () => {
    const { stores } = await openPalette();
    const user = userEvent.setup();
    await user.click(screen.getByRole('option', { name: 'Add this page to favorites' }));
    expect(stores.nav.getState().favorites.map((f) => f.href)).toEqual(['/']);

    act(() => stores.ui.getState().setCommandPaletteOpen(true));
    await user.click(screen.getByRole('option', { name: 'Switch to Nexus Properties Ltd.' }));
    expect(stores.session.getState().companyId).toBe('0190f5a2-0000-7000-8000-000000000002');
  });

  it('shows favorites and recent in their own groups', () => {
    const ctx = makeWrapper();
    ctx.stores.nav.getState().toggleFavorite({ href: '/crm/leads', label: { en: 'Leads' } });
    ctx.stores.nav.getState().addRecent({ href: '/real-estate/sales', label: { en: 'Sales' } });
    render(<CommandPalette />, { wrapper: ctx.wrapper });
    act(() => ctx.stores.ui.getState().setCommandPaletteOpen(true));
    const fav = screen.getByRole('group', { name: 'Favorites' });
    expect(fav.textContent).toContain('Leads');
    expect(screen.getByRole('group', { name: 'Recent' }).textContent).toContain('Sales');
    expect(screen.getByRole('option', { name: 'Clear recent pages' })).toBeTruthy();
  });

  it('lists only the pages the user holds menu.<key> for (09 §2.1)', async () => {
    await openPalette('en', ['menu.re.units', 'menu.acc.vouchers']);
    expect(screen.getByRole('option', { name: 'Units' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Vouchers' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Bookings' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Leads' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Dashboard' })).toBeNull();
  });
});
