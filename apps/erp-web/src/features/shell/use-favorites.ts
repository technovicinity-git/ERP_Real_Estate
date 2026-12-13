'use client';
// Pin / unpin with feedback: pinning confirms with a toast; unpinning offers Undo
// (14 §1.10 "Forgiving", §6). Shared by the page toggle and the command palette.
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { type NavEntry, useStoreApis } from '@nexus/stores';
import { toast, toastWithUndo } from '@nexus/ui';
import { useCallback } from 'react';

export function useFavoriteActions() {
  const { t, locale } = useI18n();
  const { nav } = useStoreApis();

  const toggle = useCallback(
    (entry: NavEntry) => {
      const page = resolveText(entry.label, locale);
      const removed = nav.getState().removeFavorite(entry.href);
      if (!removed) {
        nav.getState().toggleFavorite(entry);
        toast.success(t('shell.favorites.added', { page }));
        return;
      }
      toastWithUndo(t('shell.favorites.removed', { page }), {
        undoLabel: t('ui.undo'),
        onUndo: () => nav.getState().restoreFavorite(removed.entry, removed.index),
      });
    },
    [nav, t, locale],
  );

  const clearRecent = useCallback(() => {
    const cleared = nav.getState().clearRecent();
    if (cleared.length === 0) return;
    toastWithUndo(t('shell.recent.cleared'), {
      undoLabel: t('ui.undo'),
      onUndo: () => nav.getState().restoreRecent(cleared),
    });
  }, [nav, t]);

  return { toggle, clearRecent };
}
