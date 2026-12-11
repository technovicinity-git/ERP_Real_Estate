'use client';
// "⌘" on Apple devices, "Ctrl" elsewhere. "Ctrl" during SSR/hydration (no mismatch).
import { useSyncExternalStore } from 'react';

const noop = () => () => undefined;

export function useModifierKey(): string {
  return useSyncExternalStore(
    noop,
    () => (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl'),
    () => 'Ctrl',
  );
}
