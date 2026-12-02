// Top bar (14 §3.1): start (menu button, logo, company switcher), centre (search),
// end (quick-create, notifications, user menu). Wraps instead of overflowing on phones.
import type { ReactNode } from 'react';

import { cn } from '../lib/cn.js';

export interface TopbarProps {
  start?: ReactNode;
  center?: ReactNode;
  end?: ReactNode;
  className?: string;
}

export function Topbar({ start, center, end, className }: TopbarProps) {
  return (
    <header
      data-slot="topbar"
      className={cn(
        'flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 border-b bg-surface px-3 py-2 sm:px-4',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">{start}</div>
      <div className="order-last w-full min-w-0 md:order-none md:w-auto md:flex-1">{center}</div>
      <div className="ml-auto flex items-center gap-1">{end}</div>
    </header>
  );
}
