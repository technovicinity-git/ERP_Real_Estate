// Skeleton — loading placeholder matching the final layout (14 §9: no spinners for pages).
// Decorative: announce loading with a role="status" container + visually hidden text.
import type { ComponentProps } from 'react';

import { cn } from '../lib/cn.js';

export function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn('animate-pulse rounded-control bg-muted', className)}
      {...props}
    />
  );
}
