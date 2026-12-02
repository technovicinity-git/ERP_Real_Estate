// Input — shadcn/ui primitive. Pair with a <label> (or aria-label); invalid state via
// aria-invalid so screen readers and styling agree.
import type { ComponentProps } from 'react';

import { cn } from '../lib/cn.js';

export function Input({ className, type = 'text', ...props }: ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'flex h-control w-full min-w-0 rounded-control border border-input bg-background px-3 py-1 text-sm transition-colors outline-none',
        'placeholder:text-muted-foreground file:border-0 file:bg-transparent file:text-sm file:font-medium',
        'focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40',
        'aria-invalid:border-danger aria-invalid:ring-danger/30',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
