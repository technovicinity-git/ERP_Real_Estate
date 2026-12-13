'use client';
// Save bar (14 §4.6 settings pattern): sticks to the bottom of the screen while a form or
// editor has unsaved changes — "N unsaved changes · Discard · Save". While it shows, leaving the
// page (reload, close, typing a URL) asks for confirmation. All text comes from props.
import { useEffect } from 'react';

import { cn } from '../lib/cn.js';
import { Button } from '../primitives/button.js';

export interface SaveBarProps {
  /** Shown while true. */
  dirty: boolean;
  /** e.g. "3 unsaved changes". */
  message: string;
  saveLabel: string;
  savingLabel: string;
  discardLabel: string;
  /** Accessible name of the bar's region, e.g. "Unsaved changes". */
  regionLabel: string;
  saving?: boolean;
  onSave: () => void;
  onDiscard: () => void;
  className?: string;
}

/** Asks before the page is left (reload, tab close) while `dirty`. */
export function useUnsavedChangesPrompt(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);
}

export function SaveBar({
  dirty,
  message,
  saveLabel,
  savingLabel,
  discardLabel,
  regionLabel,
  saving = false,
  onSave,
  onDiscard,
  className,
}: SaveBarProps) {
  useUnsavedChangesPrompt(dirty);
  if (!dirty) return null;
  return (
    <div
      role="region"
      aria-label={regionLabel}
      data-slot="save-bar"
      className={cn(
        'sticky bottom-0 z-20 -mx-4 mt-4 flex flex-wrap items-center justify-between gap-3 border-t bg-surface px-4 py-3 shadow-2 sm:mx-0 sm:rounded-card sm:border',
        className,
      )}
    >
      <p className="text-sm font-medium" aria-live="polite">
        {message}
      </p>
      <div className="flex gap-2">
        <Button type="button" variant="ghost" onClick={onDiscard} disabled={saving}>
          {discardLabel}
        </Button>
        <Button type="button" onClick={onSave} disabled={saving}>
          {saving ? savingLabel : saveLabel}
        </Button>
      </div>
    </div>
  );
}
