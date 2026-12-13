// Offline banner (14 §6 "Offline/connection lost"): a persistent notice at the top of the
// content while there is no connection. Presentational — the app decides when to show it
// and passes the (translated) text. role="status" announces it politely once.
import { AlertIcon } from '@nexus/icons';
import type { ReactNode } from 'react';

import { cn } from '../lib/cn.js';

export interface OfflineBannerProps {
  title: ReactNode;
  description?: ReactNode;
  className?: string;
}

export function OfflineBanner({ title, description, className }: OfflineBannerProps) {
  return (
    <div
      role="status"
      data-slot="offline-banner"
      className={cn(
        'flex items-start gap-3 rounded-card border border-warning/40 bg-warning-subtle px-4 py-3 text-sm text-warning-subtle-foreground',
        className,
      )}
    >
      <AlertIcon size={20} className="mt-px shrink-0" />
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        {description ? <p className="mt-0.5">{description}</p> : null}
      </div>
    </div>
  );
}
