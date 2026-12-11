'use client';
// Command menu — shadcn/ui Command on cmdk: an input (combobox) filtering a list of options
// (listbox) with groups, keyboard navigation (↑ ↓ Home End, Enter) and fuzzy matching.
// `CommandDialog` puts it in our Dialog (focus trap, Esc, focus return). All text comes in
// as props (no hard-coded strings in packages/ui).
import { SearchIcon } from '@nexus/icons';
import { Command as CommandPrimitive } from 'cmdk';
import type { ComponentProps, ReactNode } from 'react';

import { cn } from '../lib/cn.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './dialog.js';

export function Command({ className, ...props }: ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      data-slot="command"
      className={cn(
        'flex h-full w-full flex-col overflow-hidden rounded-card bg-popover text-popover-foreground',
        className,
      )}
      {...props}
    />
  );
}

export type CommandDialogProps = ComponentProps<typeof Dialog> & {
  /** Dialog name for screen readers, e.g. t('shell.palette.title'). */
  title: string;
  /** How to use it, for screen readers. */
  description: string;
  closeLabel: string;
  /** Props for the inner <Command> (filter, value, loop…). */
  commandProps?: ComponentProps<typeof CommandPrimitive>;
  className?: string;
  children: ReactNode;
};

export function CommandDialog({
  title,
  description,
  closeLabel,
  commandProps,
  className,
  children,
  ...props
}: CommandDialogProps) {
  return (
    <Dialog {...props}>
      <DialogContent
        closeLabel={closeLabel}
        // Top-anchored, so the list grows downward and the input never jumps.
        className={cn(
          'top-[12dvh] max-w-xl translate-y-0 gap-0 overflow-hidden p-0 sm:top-[15dvh]',
          className,
        )}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">{description}</DialogDescription>
        <Command loop {...commandProps}>
          {children}
        </Command>
      </DialogContent>
    </Dialog>
  );
}

export function CommandInput({
  className,
  ...props
}: ComponentProps<typeof CommandPrimitive.Input>) {
  return (
    <div data-slot="command-input-wrapper" className="flex items-center gap-2 border-b px-3 pr-12">
      <SearchIcon size={16} className="shrink-0 text-muted-foreground" />
      <CommandPrimitive.Input
        data-slot="command-input"
        className={cn(
          'flex h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
        {...props}
      />
    </div>
  );
}

export function CommandList({ className, ...props }: ComponentProps<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      className={cn('max-h-[min(24rem,60dvh)] overflow-x-hidden overflow-y-auto p-1', className)}
      {...props}
    />
  );
}

export function CommandEmpty({
  className,
  ...props
}: ComponentProps<typeof CommandPrimitive.Empty>) {
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      className={cn('px-3 py-6 text-center text-sm text-muted-foreground', className)}
      {...props}
    />
  );
}

export function CommandGroup({
  className,
  ...props
}: ComponentProps<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      className={cn(
        'overflow-hidden py-1 text-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}

/**
 * Visual divider between groups. Purely decorative: cmdk's own Separator has
 * role="separator", which a listbox may not contain (axe aria-required-children); the
 * group headings already structure the list for screen readers.
 */
export function CommandSeparator({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      aria-hidden="true"
      data-slot="command-separator"
      className={cn('-mx-1 my-1 h-px bg-border', className)}
      {...props}
    />
  );
}

export function CommandItem({ className, ...props }: ComponentProps<typeof CommandPrimitive.Item>) {
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      className={cn(
        // min-h, not h: long (Bangla) labels wrap instead of being cut.
        'relative flex min-h-control cursor-default items-center gap-3 rounded-control px-2.5 py-1.5 text-sm leading-snug outline-none select-none',
        'data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground',
        'data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50',
        '[&_svg]:shrink-0',
        className,
      )}
      {...props}
    />
  );
}

/** Right-aligned key hint inside an item, e.g. <CommandShortcut>Ctrl K</CommandShortcut>. */
export function CommandShortcut({ className, ...props }: ComponentProps<'span'>) {
  return (
    <span
      data-slot="command-shortcut"
      className={cn('ml-auto text-xs tracking-widest text-muted-foreground', className)}
      {...props}
    />
  );
}
