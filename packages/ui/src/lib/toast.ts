// Toast helpers (14 §6, §1.10 "Forgiving"): success with Undo for non-financial actions.
// Never for money postings — those are reversed with a reversing entry, not undone.
// The Undo button is a real button in sonner's live region; keyboard users reach the toasts
// with Alt+T (sonner's hotkey), and the timer pauses while a toast has focus or hover.
import { toast } from 'sonner';

export interface UndoToastOptions {
  /** Button text, e.g. t('ui.undo'). */
  undoLabel: string;
  onUndo: () => void;
  /** Longer than the 4 s default so there is time to react. */
  duration?: number;
}

export function toastWithUndo(
  message: string,
  { undoLabel, onUndo, duration = 6000 }: UndoToastOptions,
) {
  return toast.success(message, {
    duration,
    action: { label: undoLabel, onClick: onUndo },
  });
}
