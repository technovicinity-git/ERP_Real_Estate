// Textarea — shadcn/ui primitive, styled like Input. Pair with a <label>; invalid state via
// aria-invalid.
import type { ComponentProps } from 'react';

import { cn } from '../lib/cn.js';

export function Textarea({ className, rows = 4, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      rows={rows}
      data-slot="textarea"
      className={cn(
        'flex w-full min-w-0 rounded-control border border-input bg-background px-3 py-2 text-sm transition-colors outline-none',
        'placeholder:text-muted-foreground',
        'focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40',
        'aria-invalid:border-danger aria-invalid:ring-danger/30',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
