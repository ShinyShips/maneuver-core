import { useEffect, useState } from 'react';
import { canonicalDocumentQueue } from '@/core/sync/canonicalDocumentQueue';

export function useRemoteSyncQueueHealth() {
  const [queueHealth, setQueueHealth] = useState(() => canonicalDocumentQueue.getHealth());

  useEffect(() => {
    const handleQueueChanged = () => {
      setQueueHealth(canonicalDocumentQueue.getHealth());
    };

    const unsubscribeQueue = canonicalDocumentQueue.subscribe(handleQueueChanged);
    window.addEventListener('remoteSyncConnectionChanged', handleQueueChanged);
    window.addEventListener('storage', handleQueueChanged);

    return () => {
      unsubscribeQueue();
      window.removeEventListener('remoteSyncConnectionChanged', handleQueueChanged);
      window.removeEventListener('storage', handleQueueChanged);
    };
  }, []);

  return queueHealth;
}
