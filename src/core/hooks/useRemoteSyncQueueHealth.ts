import { useEffect, useState } from 'react';
import { canonicalDocumentQueue } from '@/core/sync/canonicalDocumentQueue';
import type { QueueHealth } from '@/core/sync/types';

/** Reads the queue now and whenever it changes, here or in another tab. */
function useSyncQueue<T>(read: () => Promise<T>, initial: T): T {
  const [value, setValue] = useState(initial);

  useEffect(() => {
    let latest = 0;
    const refresh = () => {
      const request = ++latest;
      read().then(
        // An earlier, slower read must not replace a newer one.
        next => request === latest && setValue(next),
        error => console.warn('Could not read the sync queue:', error)
      );
    };

    refresh();
    const unsubscribe = canonicalDocumentQueue.subscribe(refresh);
    window.addEventListener('remoteSyncConnectionChanged', refresh);
    window.addEventListener('storage', refresh);

    return () => {
      latest = -1;
      unsubscribe();
      window.removeEventListener('remoteSyncConnectionChanged', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [read]);

  return value;
}

const readHealth = () => canonicalDocumentQueue.getHealth();
const EMPTY: QueueHealth = { state: 'idle', pendingWrites: 0 };

export function useRemoteSyncQueueHealth(): QueueHealth {
  return useSyncQueue(readHealth, EMPTY);
}

const countQueuedMatches = async () =>
  (await canonicalDocumentQueue.list({ documentType: 'match-scouting-entry' })).length;

export function useQueuedMatchCount(): number {
  return useSyncQueue(countQueuedMatches, 0);
}
