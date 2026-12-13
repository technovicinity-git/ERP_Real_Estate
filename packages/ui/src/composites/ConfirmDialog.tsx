'use client';
// Confirmation for destructive or money actions (14 §6): states the consequence, uses a
// danger button, and can require typing a phrase for irreversible/bulk actions. While
// `onConfirm` runs, both buttons are disabled; on success the dialog closes, on error it
// stays open (the caller shows the error).
import { AlertDialog } from 'radix-ui';
import { type ReactNode, useId, useState } from 'react';

import { cn } from '../lib/cn.js';
import { buttonVariants } from '../primitives/button.js';
import { Input } from '../primitives/input.js';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  /** The consequence, e.g. "This will reverse MR-0042 and its accounting entries." */
  description: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  /** May return a promise; the dialog closes when it resolves. */
  onConfirm: () => void | Promise<void>;
  tone?: 'default' | 'danger';
  /** Type-to-confirm: the confirm button stays disabled until this exact text is typed. */
  confirmPhrase?: string;
  /** Label for the phrase input, e.g. "Type MR-0042 to confirm". Required with confirmPhrase. */
  confirmPhraseLabel?: string;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  tone = 'default',
  confirmPhrase,
  confirmPhraseLabel,
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState('');
  const [pending, setPending] = useState(false);
  const inputId = useId();
  const phraseOk = confirmPhrase === undefined || typed.trim() === confirmPhrase;

  const change = (next: boolean) => {
    if (pending) return;
    if (!next) setTyped('');
    onOpenChange(next);
  };

  const confirm = async (event: { preventDefault: () => void }) => {
    event.preventDefault(); // keep open until the action finishes
    if (!phraseOk || pending) return;
    setPending(true);
    try {
      await onConfirm();
      setTyped('');
      onOpenChange(false);
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog.Root open={open} onOpenChange={change}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <AlertDialog.Content
          data-slot="confirm-dialog"
          className="fixed top-1/2 left-1/2 z-50 grid w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-4 rounded-dialog border bg-popover p-6 text-popover-foreground shadow-3 data-[state=open]:animate-in data-[state=open]:zoom-in-95"
        >
          <div className="flex flex-col gap-2">
            <AlertDialog.Title className="text-lg font-semibold">{title}</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground">
              {description}
            </AlertDialog.Description>
          </div>
          {confirmPhrase !== undefined ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={inputId} className="text-sm font-medium">
                {confirmPhraseLabel}
              </label>
              <Input
                id={inputId}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          ) : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <AlertDialog.Cancel
              disabled={pending}
              className={buttonVariants({ variant: 'outline' })}
            >
              {cancelLabel}
            </AlertDialog.Cancel>
            <AlertDialog.Action
              disabled={!phraseOk || pending}
              aria-busy={pending || undefined}
              onClick={(e) => void confirm(e)}
              className={cn(
                buttonVariants({ variant: tone === 'danger' ? 'destructive' : 'default' }),
              )}
            >
              {confirmLabel}
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
