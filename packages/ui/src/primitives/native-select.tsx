// NativeSelect — the browser's own <select>, styled like Input. For dense editors (Studio
// designers) where many small pickers sit in one panel: fully keyboard/screen-reader native,
// no popup layer. Use Select (Radix) for regular forms.
import type { ComponentProps } from 'react';

import { cn } from '../lib/cn.js';

export function NativeSelect({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <select
      data-slot="native-select"
      className={cn(
        'flex h-control w-full min-w-0 rounded-control border border-input bg-background px-2 py-1 text-sm transition-colors outline-none',
        'focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40',
        'aria-invalid:border-danger aria-invalid:ring-danger/30',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}
