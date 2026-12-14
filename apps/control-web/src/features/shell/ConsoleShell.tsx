'use client';
// The vendor console shell (14 §3): sidebar with the areas the user's permission keys open,
// topbar (product, theme, language, account menu), the page in <main>. Sessions that still owe
// the second factor, its enrolment or a password change are sent to that step first.
import { useI18n } from '@nexus/i18n/react';
import {
  AlertIcon,
  BuildingIcon,
  DashboardIcon,
  DownloadIcon,
  HelpIcon,
  LockIcon,
  MenuIcon,
  ProjectIcon,
  ReportIcon,
} from '@nexus/icons';
import {
  AppShell,
  Button,
  type LinkComponent,
  Sidebar,
  type SidebarGroup,
  Topbar,
} from '@nexus/ui';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useMemo, useState } from 'react';

import { useVendorMe } from '../auth/hooks';
import { LanguageToggle } from './LanguageToggle';
import { consoleNav } from './nav';
import { ThemeToggle } from './ThemeToggle';
import { UserMenu } from './UserMenu';

const NavLink: LinkComponent = (props) => <Link prefetch={false} {...props} />;
const ICONS = {
  overview: <DashboardIcon size={20} />,
  clients: <BuildingIcon size={20} />,
  catalog: <ProjectIcon size={20} />,
  monitoring: <ReportIcon size={20} />,
  alerts: <AlertIcon size={20} />,
  support: <HelpIcon size={20} />,
  releases: <DownloadIcon size={20} />,
  security: <LockIcon size={20} />,
} as const;

export function ConsoleShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const router = useRouter();
  const me = useVendorMe();
  // The drawer belongs to the page it was opened on: following a link closes it.
  const [navOpenOn, setNavOpenOn] = useState<string | null>(null);
  const navOpen = navOpenOn === pathname;
  const setNavOpen = (open: boolean) => setNavOpenOn(open ? pathname : null);

  const stage = me.data?.stage;
  const mustChange = me.data?.user.mustChangePassword === true;
  useEffect(() => {
    const next = encodeURIComponent(pathname);
    if (stage === 'enroll') router.replace(`/enroll?next=${next}`);
    else if (mustChange) router.replace(`/change-password?next=${next}`);
  }, [stage, mustChange, pathname, router]);

  const groups: SidebarGroup[] = useMemo(() => {
    const keys = new Set(me.data?.permissions ?? []);
    return consoleNav((key) => keys.has(key)).map((g) => ({
      id: g.id,
      label: t(g.label),
      items: g.items.map((i) => ({
        id: i.id,
        label: t(i.label),
        href: i.href,
        icon: ICONS[i.id],
        active: i.href === '/' ? pathname === '/' : pathname.startsWith(i.href),
      })),
    }));
  }, [me.data, pathname, t]);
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
          linkComponent={NavLink}
          collapsed={placement === 'drawer' ? false : 'auto'}
        />
      )}
      topbar={
        <Topbar
          start={
            <>
              <Button
                variant="ghost"
                size="icon"
                className="lg:hidden"
                aria-label={t('shell.nav.open')}
                aria-expanded={navOpen}
                onClick={() => setNavOpen(true)}
              >
                <MenuIcon size={20} />
              </Button>
              <Link href="/" className="flex flex-col leading-tight">
                <span className="text-sm font-semibold">{t('cp.app.name')}</span>
                <span className="hidden text-xs text-muted-foreground sm:block">
                  {t('cp.app.tagline')}
                </span>
              </Link>
            </>
          }
          end={
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <LanguageToggle />
              <UserMenu />
            </div>
          }
        />
      }
    >
      {children}
    </AppShell>
  );
}
