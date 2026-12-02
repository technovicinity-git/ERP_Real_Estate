'use client';
// Light/dark toggle (14 §2.2). A toggle button: its state is exposed with aria-pressed.
import { useI18n } from '@nexus/i18n/react';
import { MoonIcon } from '@nexus/icons';
import { Button } from '@nexus/ui';
import { useTheme } from 'next-themes';
import { useSyncExternalStore } from 'react';

const subscribe = () => () => undefined;

/** False during SSR and hydration, true afterwards: the theme is only known in the browser. */
function useIsClient(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

export function ThemeToggle() {
  const { t } = useI18n();
  const { resolvedTheme, setTheme } = useTheme();
  const isClient = useIsClient();
  const isDark = isClient && resolvedTheme === 'dark';

  return (
    <Button
      variant="outline"
      size="sm"
      aria-pressed={isDark}
      // The "on" state must be visible, not only announced (aria-pressed).
      className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
    >
      {/* Decorative: the visible text names the button. */}
      <MoonIcon size={16} />
      {t('shell.theme.dark')}
    </Button>
  );
}
