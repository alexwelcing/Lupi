import { useSyncExternalStore } from 'react';
import { getComfort, subscribeComfort, type Comfort } from './comfortState';

export * from './comfortState';

export function useComfort(): Comfort {
  return useSyncExternalStore(subscribeComfort, getComfort, () => 'standard');
}
