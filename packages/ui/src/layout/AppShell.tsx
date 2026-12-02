'use client';
// Application shell (14 §3.1–3.2): sidebar + topbar + main.
//   ≥ 1024px  the sidebar is a rail beside the content (icons-only up to 1279px when the
//             sidebar uses collapsed="auto");
//   < 1024px  the sidebar opens as a drawer (Sheet) from the topbar's menu button.
// The drawer's open state is controlled by the app (the Zustand ui store, P0-10).
import { type ReactNode, useRef } from 'react';

import { cn } from '../lib/cn.js';
import { Sheet, SheetContent, SheetTitle } from '../primitives/sheet.js';

export interface AppShellProps {
  /** Renders the sidebar for each placement (the same nav, two layouts). */
  sidebar: (placement: 'rail' | 'drawer') => ReactNode;
  topbar: ReactNode;
  children: ReactNode;
  /** Drawer state on small screens. */
  navOpen: boolean;
  onNavOpenChange: (open: boolean) => void;
  /** Drawer heading (screen readers), e.g. t('ui.mainNavigation'). */
  navTitle: string;
  /** Drawer ✕ button name, e.g. t('ui.close'). */
  closeLabel: string;
  /** Target of the "skip to main content" link. Default "main". */
  mainId?: string;
  className?: string;
}

export function AppShell({
  sidebar,
  topbar,
  children,
  navOpen,
  onNavOpenChange,
  navTitle,
  closeLabel,
  mainId = 'main',
  className,
}: AppShellProps) {
  // The drawer is opened by an app button, not a Radix trigger, so Radix can't return focus
  // on close by itself: remember what had focus when it opened and go back there (14 §8).
  const openerRef = useRef<HTMLElement | null>(null);
  return (
    <div data-slot="app-shell" className={cn('flex min-h-dvh bg-background', className)}>
      <aside className="sticky top-0 hidden h-dvh shrink-0 border-r lg:block">
        {sidebar('rail')}
      </aside>
      <Sheet open={navOpen} onOpenChange={onNavOpenChange}>
        <SheetContent
          side="left"
          closeLabel={closeLabel}
          className="w-72 p-0 lg:hidden"
          onOpenAutoFocus={() => {
            openerRef.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
          }}
          onCloseAutoFocus={(event) => {
            const opener = openerRef.current;
            if (opener?.isConnected) {
              event.preventDefault();
              opener.focus();
            }
          }}
        >
          <SheetTitle className="sr-only">{navTitle}</SheetTitle>
          {sidebar('drawer')}
        </SheetContent>
      </Sheet>
      <div className="flex min-w-0 flex-1 flex-col">
        {topbar}
        <main id={mainId} tabIndex={-1} className="min-w-0 flex-1 p-4 outline-none sm:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
