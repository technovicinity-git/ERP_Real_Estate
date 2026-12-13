'use client';
// Connection state, shared with TanStack Query's onlineManager so the banner and the data
// layer agree: queries pause offline and refetch on reconnect (refetchOnReconnect).
import { onlineManager } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

const subscribe = (onChange: () => void) => onlineManager.subscribe(onChange);

export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => onlineManager.isOnline(),
    () => true,
  );
}

/** Forms disable Save while offline (14 §6). */
export const useCanSave = useOnline;
