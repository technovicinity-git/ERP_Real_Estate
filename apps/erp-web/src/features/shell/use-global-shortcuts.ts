'use client';
// One keydown listener for the shell's shortcuts (see shortcuts.ts). Mounted once at the
// root (providers.tsx), not in the shell: the shell remounts between the (app) layout and
// the root 404, and a key pressed during that remount would otherwise be lost. The palette
// and sheet open state lives in the ui store, so it survives a remount.
import { useStoreApis } from '@nexus/stores';
import { useEffect } from 'react';

import { isTypingTarget, matchShortcut } from './shortcuts';

export function useGlobalShortcuts() {
  const { ui, preferences } = useStoreApis();
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing) return;
      const command = matchShortcut(e, isTypingTarget(e.target));
      if (!command) return;
      e.preventDefault();
      if (command === 'palette') ui.getState().toggleCommandPalette();
      else if (command === 'help') ui.getState().setShortcutsOpen(true);
      else preferences.getState().toggleSidebar();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ui, preferences]);
}

/** Renders nothing; attaches the global shortcuts for as long as the app is mounted. */
export function GlobalShortcuts() {
  useGlobalShortcuts();
  return null;
}
