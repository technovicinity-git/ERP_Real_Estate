// Keyboard shortcuts (14 §8, §10): ONE list drives both the key handler and the "?" sheet,
// so they can't drift apart.
import type { MessageKey } from '@nexus/i18n';

export type ShortcutCommand = 'palette' | 'help' | 'sidebar';

export interface ShortcutInfo {
  /** Key combinations, each shown as <kbd> keys; alternatives are separate entries. */
  keys: readonly (readonly string[])[];
  label: MessageKey;
}

/** For the sheet. `mod` is "Ctrl" or "⌘" for the user's platform. */
export function shortcutList(mod: string): ShortcutInfo[] {
  return [
    { keys: [[mod, 'K']], label: 'shell.shortcuts.palette' },
    { keys: [['?']], label: 'shell.shortcuts.help' },
    { keys: [['[']], label: 'shell.shortcuts.sidebar' },
    // sonner's own hotkey: focuses the toasts (e.g. to reach Undo).
    { keys: [['Alt', 'T']], label: 'shell.shortcuts.toasts' },
    { keys: [['Esc']], label: 'shell.shortcuts.close' },
    { keys: [['Tab']], label: 'shell.shortcuts.skip' },
  ];
}

type KeyInfo = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>;

/**
 * Which command a key press means, if any. Ctrl/⌘+K works everywhere (also in fields);
 * single-key shortcuts never fire while typing or with a modifier held.
 */
export function matchShortcut(e: KeyInfo, typing: boolean): ShortcutCommand | null {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') return 'palette';
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === '?') return 'help';
  if (e.key === '[') return 'sidebar';
  return null;
}

/** True when keys typed go into a field (inputs, text areas, selects, rich text, comboboxes). */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) {
    return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file'].includes(
      target.type,
    );
  }
  return target.getAttribute('role') === 'combobox' && target.tagName !== 'BUTTON';
}
