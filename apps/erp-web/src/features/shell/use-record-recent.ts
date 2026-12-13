'use client';
// Visiting a menu page adds it to Recent (records join with the entity pages, P2-11).
import { useStoreApis } from '@nexus/stores';
import { useEffect } from 'react';

import { useCurrentPage } from './use-current-page';

export function useRecordRecent() {
  const page = useCurrentPage();
  const { nav } = useStoreApis();
  useEffect(() => {
    if (page) nav.getState().addRecent(page);
  }, [page, nav]);
}
