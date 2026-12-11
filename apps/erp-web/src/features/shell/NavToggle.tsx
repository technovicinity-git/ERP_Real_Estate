'use client';
// Opens the navigation drawer below 1024px (14 §3.2). Hidden where the sidebar is a rail.
import { useI18n } from '@nexus/i18n/react';
import { MenuIcon } from '@nexus/icons';
import { useUiStore } from '@nexus/stores';
import { Button } from '@nexus/ui';

export function NavToggle() {
  const { t } = useI18n();
  const open = useUiStore((s) => s.mobileNavOpen);
  const setOpen = useUiStore((s) => s.setMobileNavOpen);
  return (
    <Button
      variant="ghost"
      size="icon"
      className="lg:hidden"
      aria-label={t('shell.nav.open')}
      aria-expanded={open}
      onClick={() => setOpen(true)}
    >
      <MenuIcon size={20} />
    </Button>
  );
}
