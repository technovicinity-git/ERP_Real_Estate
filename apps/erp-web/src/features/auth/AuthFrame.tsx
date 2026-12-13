'use client';
// Frame of the sign-in pages: brand at the top, a centred card, language and theme switch.
import Image from 'next/image';
import type { ReactNode } from 'react';

import { LanguageToggle } from '../shell/LanguageToggle';
import { ThemeToggle } from '../shell/ThemeToggle';
import { useShellData } from '../shell/use-shell-data';

export function AuthFrame({ children }: { children: ReactNode }) {
  const { branding } = useShellData();
  return (
    <div className="flex min-h-dvh flex-col bg-surface-muted">
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2">
          {branding.logoUrl ? (
            <Image
              src={branding.logoUrl}
              alt=""
              width={28}
              height={28}
              priority
              unoptimized
              className="size-7"
            />
          ) : null}
          <span className="text-base font-semibold">{branding.name}</span>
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
        <div className="w-full max-w-sm rounded-card border bg-surface p-6 shadow-1 sm:p-8">
          {children}
        </div>
      </main>
    </div>
  );
}
