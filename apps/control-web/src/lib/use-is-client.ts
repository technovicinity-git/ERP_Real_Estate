// True after hydration, false on the server and while hydrating (useSyncExternalStore with a
// server snapshot): lets a component render exactly the server HTML first, then switch.
import { useSyncExternalStore } from 'react';

const subscribe = () => () => undefined;

export function useIsClient(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
