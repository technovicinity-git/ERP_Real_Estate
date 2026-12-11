'use client';
// "Add to favorites" / "Remove from favorites" for the current menu page. The label says
// what will happen (so no aria-pressed); the star is filled while pinned.
import { useI18n } from '@nexus/i18n/react';
import { StarIcon } from '@nexus/icons';
import { selectIsFavorite, useNavStore } from '@nexus/stores';
import { Button, cn } from '@nexus/ui';

import { useCurrentPage } from './use-current-page';
import { useFavoriteActions } from './use-favorites';

export function FavoriteToggle() {
  const { t } = useI18n();
  const page = useCurrentPage();
  const pinned = useNavStore(selectIsFavorite(page?.href ?? ''));
  const { toggle } = useFavoriteActions();
  if (!page) return null;
  const label = pinned ? t('shell.favorites.remove') : t('shell.favorites.add');
  return (
    <Button variant="outline" size="sm" onClick={() => toggle(page)}>
      <StarIcon size={16} className={cn(pinned && 'fill-current text-primary')} />
      {label}
    </Button>
  );
}
