import { useCallback, useEffect, useState } from 'react';
import { readJoinedDatasetOverview } from '@/core/sync/remoteSyncEngine';
import type { RemoteSyncConnection } from '@/core/sync/remoteSyncConnection';
import type { JoinedDatasetOverview } from '@/core/sync/types';

export interface JoinedDatasetOverviewState {
  overview: JoinedDatasetOverview | null;
  loading: boolean;
  error: string | null;
  refresh(): Promise<void>;
}

export function useJoinedDatasetOverview(
  connection: RemoteSyncConnection | null
): JoinedDatasetOverviewState {
  const [overview, setOverview] = useState<JoinedDatasetOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!connection) {
      setOverview(null);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      setOverview(await readJoinedDatasetOverview());
    } catch (refreshError) {
      setError(
        refreshError instanceof Error ? refreshError.message : 'Dataset health could not be loaded.'
      );
    } finally {
      setLoading(false);
    }
  }, [connection]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { overview, loading, error, refresh };
}
