'use client';
// Collapses the sidebar rail to icons (remembered in the `nexus_prefs` cookie, P0-10).
// The label says what the button will do, so no aria-pressed (it would contradict it).
import { useI18n } from '@nexus/i18n/react';
import { ChevronLeftIcon, ChevronRightIcon } from '@nexus/icons';
import { usePreferencesStore } from '@nexus/stores';
import { Button, cn } from '@nexus/ui';

export function SidebarCollapseToggle() {
  const { t } = useI18n();
  const collapsed = usePreferencesStore((s) => s.sidebarCollapsed);
  const toggle = usePreferencesStore((s) => s.toggleSidebar);
  const label = collapsed ? t('shell.sidebar.expand') : t('shell.sidebar.collapse');
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={label}
      title={label}
      onClick={toggle}
      // Icon only while the rail is narrow (always when collapsed, below 1280px otherwise).
      className={cn('w-full', collapsed ? 'justify-center' : 'justify-center xl:justify-start')}
    >
      {collapsed ? <ChevronRightIcon size={16} /> : <ChevronLeftIcon size={16} />}
      <span className={collapsed ? 'sr-only' : 'sr-only xl:not-sr-only'}>{label}</span>
    </Button>
  );
}
