'use client';
// The runtime app shell (14 §3): sidebar (favorites, recent, menu metadata), topbar
// (brand, company switcher, search, notifications, theme, language), the command palette,
// shortcuts sheet and offline banner, and the page in <main>. The page content is keyed by the
// tab's company, so a company switch remounts it (fresh queries, no stale form values)
// while the shell itself stays put.
import { useMe, usePermissions } from '@nexus/api-client';
import { visibleMenu } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { useNavStore, usePreferencesStore, useSessionStore, useUiStore } from '@nexus/stores';
import { AppShell, type LinkComponent, Sidebar, Topbar } from '@nexus/ui';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Fragment, type ReactNode, useEffect, useMemo } from 'react';

import { BrandLink } from './BrandLink';
import { CommandPalette } from './CommandPalette';
import { CompanySwitcher } from './CompanySwitcher';
import { LanguageToggle } from './LanguageToggle';
import { LicenseBanner } from './LicenseBanner';
import { NavToggle } from './NavToggle';
import { NotificationsBell } from './NotificationsBell';
import { OfflineNotice } from './OfflineNotice';
import { SearchButton } from './SearchButton';
import { ShortcutsDialog } from './ShortcutsDialog';
import { SidebarCollapseToggle } from './SidebarCollapseToggle';
import { ThemeToggle } from './ThemeToggle';
import { toNavGroup, toSidebarGroups } from './to-sidebar-groups';
import { useRecordRecent } from './use-record-recent';
import { useShellData } from './use-shell-data';
import { UserMenu } from './UserMenu';
import { ViewAsBanner } from './ViewAsBanner';

/** Recent pages shown in the sidebar (the palette shows them too). */
const SIDEBAR_RECENT = 5;

/**
 * Menu links don't prefetch on sight: a real menu has dozens of entries, and prefetching
 * them all on every page would be wasted work. They still load fast on click.
 */
const MenuLink: LinkComponent = (props) => <Link prefetch={false} {...props} />;

export function ErpShell({ children }: { children: ReactNode }) {
  const { t, locale } = useI18n();
  const pathname = usePathname();
  const router = useRouter();
  const me = useMe();
  const permissions = usePermissions();
  const { menu } = useShellData();
  const navOpen = useUiStore((s) => s.mobileNavOpen);
  const setNavOpen = useUiStore((s) => s.setMobileNavOpen);
  const collapsed = usePreferencesStore((s) => s.sidebarCollapsed);
  const companyId = useSessionStore((s) => s.companyId);
  const favorites = useNavStore((s) => s.favorites);
  const recent = useNavStore((s) => s.recent);
  const closedGroups = useNavStore((s) => s.closedGroups);
  const toggleGroup = useNavStore((s) => s.toggleGroup);

  useRecordRecent();

  // Signed in with a temporary password: nothing else works until it's changed (09 §1).
  const mustChange = me.data?.user.mustChangePassword === true;
  useEffect(() => {
    if (mustChange) router.replace(`/change-password?next=${encodeURIComponent(pathname)}`);
  }, [mustChange, pathname, router]);

  // Members have only the portal (P5b-12).
  const isMember = me.data?.user.kind === 'member';
  useEffect(() => {
    if (isMember) router.replace('/portal');
  }, [isMember, router]);

  // Following a link closes the drawer.
  useEffect(() => {
    setNavOpen(false);
  }, [pathname, setNavOpen]);

  const groups = useMemo(
    () =>
      [
        toNavGroup('favorites', t('shell.favorites.group'), favorites, locale),
        toNavGroup('recent', t('shell.recent.group'), recent.slice(0, SIDEBAR_RECENT), locale),
        // Only items the user holds `menu.<key>` for (09 §2.1); empty groups disappear.
        ...toSidebarGroups(visibleMenu(menu, permissions.has), locale, pathname),
      ].filter((g) => g !== null),
    [menu, locale, pathname, favorites, recent, t, permissions],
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
          // Groups open and close from their heading; the choice is kept on this device.
          closedGroups={closedGroups}
          onToggleGroup={toggleGroup}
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
              <BrandLink />
              <CompanySwitcher />
            </>
          }
          center={<SearchButton />}
          end={
            <div className="flex items-center gap-2">
              <NotificationsBell />
              <ThemeToggle />
              <LanguageToggle />
              <UserMenu />
            </div>
          }
        />
      }
    >
      <ViewAsBanner />
      <LicenseBanner />
      <OfflineNotice />
      <Fragment key={companyId ?? 'default'}>{children}</Fragment>
      <CommandPalette />
      <ShortcutsDialog />
    </AppShell>
  );
}
