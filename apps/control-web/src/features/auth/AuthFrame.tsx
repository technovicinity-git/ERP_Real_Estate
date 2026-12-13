'use client';
// Frame of the sign-in pages: product name, a centred card, theme and language switch.
import { useI18n } from '@nexus/i18n/react';
import type { ReactNode } from 'react';

import { LanguageToggle } from '../shell/LanguageToggle';
import { ThemeToggle } from '../shell/ThemeToggle';

export function AuthFrame({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-dvh flex-col bg-surface-muted">
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex flex-col">
          <span className="text-base font-semibold">{t('cp.app.name')}</span>
          <span className="text-xs text-muted-foreground">{t('cp.app.tagline')}</span>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <LanguageToggle />
        </div>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="flex flex-1 items-start justify-center px-4 pt-8 pb-16 outline-none sm:pt-16"
      >
        <div
          className={`w-full ${wide ? 'max-w-md' : 'max-w-sm'} rounded-card border bg-surface p-6 shadow-1 sm:p-8`}
        >
          {children}
        </div>
      </main>
    </div>
  );
}
