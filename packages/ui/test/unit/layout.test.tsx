import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { type ReactNode, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { AppShell } from '../../src/layout/AppShell.js';
import { BackLink } from '../../src/layout/BackLink.js';
import { Breadcrumbs } from '../../src/layout/Breadcrumbs.js';
import type { LinkLikeProps } from '../../src/layout/link.js';
import { Sidebar, type SidebarGroup } from '../../src/layout/Sidebar.js';
import { Topbar } from '../../src/layout/Topbar.js';

const groups: SidebarGroup[] = [
  {
    id: 're',
    label: 'Real Estate',
    items: [
      { id: 'units', label: 'Units', href: '/units', icon: <span>U</span> },
      { id: 'book', label: 'Bookings', href: '/bookings', active: true, badge: '3' },
    ],
  },
];

describe('Breadcrumbs', () => {
  it('is a named nav; the last item is the current page; long items keep a title', () => {
    render(
      <Breadcrumbs
        label="Breadcrumb"
        items={[{ label: 'Real Estate', href: '/re' }, { label: 'A very long project name' }]}
      />,
    );
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(nav).getByRole('link', { name: 'Real Estate' }).getAttribute('href')).toBe('/re');
    const current = within(nav).getByText('A very long project name');
    expect(current.getAttribute('aria-current')).toBe('page');
    expect(current.getAttribute('title')).toBe('A very long project name');
  });

  it('renders links through a custom link component (e.g. next/link)', () => {
    const Link = ({ href, children, className }: LinkLikeProps) => (
      <a href={href} className={className} data-router="yes">
        {children}
      </a>
    );
    render(
      <Breadcrumbs
        label="B"
        linkComponent={Link}
        items={[{ label: 'Home', href: '/' }, { label: 'Here' }]}
      />,
    );
    expect(screen.getByRole('link', { name: 'Home' }).getAttribute('data-router')).toBe('yes');
  });
});

describe('Sidebar', () => {
  it("names each group's list by its heading", () => {
    render(
      <Sidebar
        label="Main navigation"
        groups={[
          { id: 'recent', label: 'Recent', items: [{ id: 'r1', label: 'Dashboard', href: '/' }] },
          {
            id: 'home',
            label: 'Home',
            items: [{ id: 'h1', label: 'Dashboard', href: '/', active: true }],
          },
        ]}
      />,
    );
    const home = screen.getByRole('list', { name: 'Home' });
    expect(within(home).getByRole('link', { name: 'Dashboard' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(
      within(screen.getByRole('list', { name: 'Recent' }))
        .getByRole('link')
        .getAttribute('aria-current'),
    ).toBeNull();
  });

  it('is a named nav; the active item has aria-current="page"', () => {
    render(<Sidebar label="Main navigation" groups={groups} />);
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(
      within(nav)
        .getByRole('link', { name: /Bookings/ })
        .getAttribute('aria-current'),
    ).toBe('page');
    expect(
      within(nav).getByRole('link', { name: 'Units' }).getAttribute('aria-current'),
    ).toBeNull();
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('collapsed: icons only visually, but links keep their accessible names', () => {
    render(<Sidebar label="Main navigation" groups={groups} collapsed />);
    const link = screen.getByRole('link', { name: /Units/ });
    expect(within(link).getByText('Units').className).toContain('sr-only');
    expect(screen.getByRole('navigation').closest('[data-slot="sidebar"]')?.className).toContain(
      'w-16',
    );
  });

  it('auto: icons only below 1280px via CSS (labels still sr-available)', () => {
    render(<Sidebar label="N" groups={groups} collapsed="auto" />);
    expect(screen.getByText('Units').className).toContain('xl:not-sr-only');
  });

  it('groups open and close from their heading (a disclosure button)', async () => {
    function Harness() {
      const [closed, setClosed] = useState<string[]>([]);
      return (
        <Sidebar
          label="N"
          groups={groups}
          closedGroups={closed}
          onToggleGroup={(id) =>
            setClosed((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))
          }
        />
      );
    }
    render(<Harness />);
    const toggle = screen.getByRole('button', { name: 'Real Estate' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('list', { name: 'Real Estate' }).className).not.toMatch(/(^| )hidden/);
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('list', { name: 'Real Estate', hidden: true }).className).toContain(
      'hidden',
    );
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  it('the icon-only rail lists every icon even for a closed group', () => {
    render(
      <Sidebar label="N" groups={groups} collapsed closedGroups={['re']} onToggleGroup={vi.fn()} />,
    );
    expect(screen.getByRole('list', { name: 'Real Estate' }).className).not.toMatch(/(^| )hidden/);
  });

  it('without onToggleGroup the heading is plain text', () => {
    render(<Sidebar label="N" groups={groups} />);
    expect(screen.queryByRole('button', { name: 'Real Estate' })).toBeNull();
  });
});

describe('Topbar', () => {
  it('renders its three areas inside a banner', () => {
    render(
      <Topbar start={<span>Logo</span>} center={<span>Search</span>} end={<span>User</span>} />,
    );
    const banner = screen.getByRole('banner');
    for (const t of ['Logo', 'Search', 'User']) expect(within(banner).getByText(t)).toBeTruthy();
  });
});

describe('AppShell', () => {
  const renderShell = (
    navOpen: boolean,
    onNavOpenChange = vi.fn(),
    children: ReactNode = 'content',
  ) =>
    render(
      <AppShell
        navOpen={navOpen}
        onNavOpenChange={onNavOpenChange}
        navTitle="Main navigation"
        closeLabel="Close"
        sidebar={(placement) => <div data-placement={placement}>nav-{placement}</div>}
        topbar={<Topbar start={<span>Top</span>} />}
      >
        {children}
      </AppShell>,
    );

  it('has a focusable <main id="main"> for the skip link and renders the rail', () => {
    renderShell(false);
    const main = screen.getByRole('main');
    expect(main.id).toBe('main');
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(screen.getByText('nav-rail')).toBeTruthy();
    expect(screen.queryByText('nav-drawer')).toBeNull();
  });

  it('opens the drawer (a named dialog) and closes it with its close button', async () => {
    const onNavOpenChange = vi.fn();
    renderShell(true, onNavOpenChange);
    const drawer = screen.getByRole('dialog', { name: 'Main navigation' });
    expect(within(drawer).getByText('nav-drawer')).toBeTruthy();
    await userEvent.setup().click(within(drawer).getByRole('button', { name: 'Close' }));
    expect(onNavOpenChange).toHaveBeenCalledWith(false);
  });

  it('returns focus to the button that opened the drawer when it closes', async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <AppShell
          navOpen={open}
          onNavOpenChange={setOpen}
          navTitle="Main navigation"
          closeLabel="Close"
          sidebar={(placement) => <div>nav-{placement}</div>}
          topbar={
            <button type="button" onClick={() => setOpen(true)}>
              Open menu
            </button>
          }
        >
          content
        </AppShell>
      );
    }
    render(<Harness />);
    const user = userEvent.setup();
    const opener = screen.getByRole('button', { name: 'Open menu' });
    await user.click(opener);
    expect(screen.getByRole('dialog', { name: 'Main navigation' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('BackLink', () => {
  it('is a link named by its destination, through the app link component', () => {
    const seen: string[] = [];
    function AppLink({ href, children, ...rest }: LinkLikeProps) {
      seen.push(href);
      return (
        <a href={href} {...rest}>
          {children}
        </a>
      );
    }
    render(<BackLink href="/real-estate/sales" label="Sales" linkComponent={AppLink} />);
    const link = screen.getByRole('link', { name: 'Sales' });
    expect(link.getAttribute('href')).toBe('/real-estate/sales');
    expect(seen).toEqual(['/real-estate/sales']);
  });
});
