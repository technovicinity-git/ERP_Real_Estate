'use client';
// Topbar entry to the command palette for mouse and touch users; shows the shortcut.
// Named by its visible text ("Search…"), so voice users can say what they see (WCAG 2.5.3);
// the key hint is aria-hidden and announced via aria-keyshortcuts instead.
import { useI18n } from '@nexus/i18n/react';
import { SearchIcon } from '@nexus/icons';
import { useUiStore } from '@nexus/stores';
import { Button } from '@nexus/ui';

import { useModifierKey } from './use-platform';

export function SearchButton() {
  const { t } = useI18n();
  const open = useUiStore((s) => s.setCommandPaletteOpen);
  const mod = useModifierKey();
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => open(true)}
      aria-keyshortcuts="Control+K Meta+K"
      aria-haspopup="dialog"
      className="w-full justify-start gap-2 text-muted-foreground md:max-w-xs"
    >
      <SearchIcon size={16} />
      <span className="flex-1 text-left">{t('shell.search.button')}</span>
      <kbd
        aria-hidden="true"
        className="hidden rounded border bg-muted px-1.5 font-mono text-xs sm:inline"
      >
        {mod} K
      </kbd>
    </Button>
  );
}
