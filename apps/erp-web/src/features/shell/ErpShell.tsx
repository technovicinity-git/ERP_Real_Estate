'use client';
// The runtime app shell (14 §3): sidebar from menu metadata, topbar with the company
// switcher, theme and language, and the page in <main>. The page content is keyed by the
// tab's company, so a company switch remounts it (fresh queries, no stale form values)
// while the shell itself stays put.
import { visibleMenu } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { usePreferencesStore, useSessionStore, useUiStore } from '@nexus/stores';
import { AppShell, type LinkComponent, Sidebar, Topbar } from '@nexus/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment, type ReactNode, useEffect, useMemo } from 'react';

import { CompanySwitcher } from './CompanySwitcher';
import { LanguageToggle } from './LanguageToggle';
import { NavToggle } from './NavToggle';
import { SidebarCollapseToggle } from './SidebarCollapseToggle';
import { ThemeToggle } from './ThemeToggle';
import { toSidebarGroups } from './to-sidebar-groups';
import { useShellData } from './use-shell-data';

/**
 * Menu links don't prefetch on sight: a real menu has dozens of entries, and prefetching
 * them all on every page would be wasted work. They still load fast on click.
 */
const MenuLink: LinkComponent = (props) => <Link prefetch={false} {...props} />;

/** Until RBAC (P1-04) every menu item is visible; then this becomes the user's `can()`. */
const canSeeEverything = () => true;

export function ErpShell({ children }: { children: ReactNode }) {
  const { t, locale } = useI18n();
  const pathname = usePathname();
  const { menu } = useShellData();
  const navOpen = useUiStore((s) => s.mobileNavOpen);
  const setNavOpen = useUiStore((s) => s.setMobileNavOpen);
  const collapsed = usePreferencesStore((s) => s.sidebarCollapsed);
  const companyId = useSessionStore((s) => s.companyId);

  // Following a link closes the drawer.
  useEffect(() => {
    setNavOpen(false);
  }, [pathname, setNavOpen]);

  const groups = useMemo(
    () => toSidebarGroups(visibleMenu(menu, canSeeEverything), locale, pathname),
    [menu, locale, pathname],
  );
  const navLabel = t('shell.nav.label');

  return (
    <AppShell
      navOpen={navOpen}
      onNavOpenChange={setNavOpen}
      navTitle={navLabel}
      closeLabel={t('shell.nav.close')}
      sidebar={(placement) => (
        <Sidebar
          label={navLabel}
          groups={groups}
          linkComponent={MenuLink}
          // The drawer always shows labels; the rail follows the user's choice.
          collapsed={placement === 'drawer' ? false : collapsed ? true : 'auto'}
          footer={placement === 'rail' ? <SidebarCollapseToggle /> : undefined}
        />
      )}
      topbar={
        <Topbar
          start={
            <>
              <NavToggle />
              <Link
                href="/"
                className="rounded-control text-base font-semibold whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t('app.name')}
              </Link>
              <CompanySwitcher />
            </>
          }
          end={
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <LanguageToggle />
            </div>
          }
        />
      }
    >
      <Fragment key={companyId ?? 'default'}>{children}</Fragment>
    </AppShell>
  );
}
