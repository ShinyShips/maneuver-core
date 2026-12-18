import { useCallback, useEffect, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { Button } from '@/core/components/ui/button';
import {
  loadRejectedRejoinRecoveryEntries,
  loadRejoinRecoveryContext,
  preparePostRejoinRecoveryBatch,
  prepareRejectedRejoinRecoveryEntries,
  refreshPostRejoinRecoveryBatchStatus,
  submitPostRejoinRecoveryBatch,
  type PreparedPostRejoinRecoveryBatch,
  type RejectedRejoinRecoveryEntry,
} from '@/core/sync/rejoinRecoveryPreparation';
import { createScoutRemoteSyncClientForConnection } from '@/core/sync/remoteSyncClientFactory';
import type { RemoteSyncConnection } from '@/core/sync/remoteSyncConnection';
import { PostRejoinRecoveryPanel } from './PostRejoinRecoveryPanel';

export interface RejoinRecoveryWorkspaceProps {
  connection: RemoteSyncConnection;
}

export function RejoinRecoveryWorkspace({ connection }: RejoinRecoveryWorkspaceProps) {
  const [preparedRecovery, setPreparedRecovery] = useState<PreparedPostRejoinRecoveryBatch | null>(
    null
  );
  const [rejectedEntries, setRejectedEntries] = useState<RejectedRejoinRecoveryEntry[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshOriginatingDeviceStatus = useCallback(async () => {
    await refreshPostRejoinRecoveryBatchStatus(
      createScoutRemoteSyncClientForConnection(connection)
    );
    setRejectedEntries(loadRejectedRejoinRecoveryEntries());
  }, [connection]);

  useEffect(() => {
    const context = loadRejoinRecoveryContext();
    if (context?.datasetId !== connection.datasetId) {
      setPreparedRecovery(null);
      return;
    }

    void preparePostRejoinRecoveryBatch()
      .then(setPreparedRecovery)
      .catch(preparationError =>
        setError(
          preparationError instanceof Error
            ? preparationError.message
            : 'Local rejoin recovery could not be prepared.'
        )
      );
  }, [connection]);

  useEffect(() => {
    void refreshOriginatingDeviceStatus().catch(statusError =>
      setError(
        statusError instanceof Error
          ? statusError.message
          : 'Submitted recovery status could not be refreshed.'
      )
    );
  }, [refreshOriginatingDeviceStatus]);

  const handleSubmit = async () => {
    setBusy(true);
    setError(null);
    try {
      const batches = await submitPostRejoinRecoveryBatch(
        createScoutRemoteSyncClientForConnection(connection),
        preparedRecovery ?? undefined
      );
      const remaining = loadRejoinRecoveryContext();
      setPreparedRecovery(remaining?.datasetId === connection.datasetId
        ? await preparePostRejoinRecoveryBatch()
        : null);
      const entryCount = batches.reduce((count, batch) => count + batch.entries.length, 0);
      setStatus(
        `Submitted ${entryCount} local entr${entryCount === 1 ? 'y' : 'ies'} in ${batches.length} review batch${batches.length === 1 ? '' : 'es'}.`
      );
      await refreshOriginatingDeviceStatus();
    } catch (submissionError) {
      setError(
        submissionError instanceof Error
          ? submissionError.message
          : 'Local recovery batch could not be submitted.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePrepareRejectedEntry = (entry: RejectedRejoinRecoveryEntry) => {
    setError(null);
    try {
      setPreparedRecovery(prepareRejectedRejoinRecoveryEntries(entry.batchId, [entry.entryId]));
      setStatus('Held recovery entry prepared for a new operator review submission.');
    } catch (preparationError) {
      setError(
        preparationError instanceof Error
          ? preparationError.message
          : 'Held recovery entry could not be prepared.'
      );
    }
  };

  return (
    <>
      {preparedRecovery && (
        <PostRejoinRecoveryPanel
          prepared={preparedRecovery}
          busy={busy}
          onSubmit={() => void handleSubmit()}
        />
      )}
      {rejectedEntries.length > 0 && (
        <Alert variant="destructive">
          <AlertTitle>Held recovery entries</AlertTitle>
          <AlertDescription className="space-y-3">
            <p>
              Operators kept these entries out of normal shared state. They remain in a separate
              local holding area until you intentionally prepare one for another operator review.
            </p>
            <ul className="space-y-2">
              {rejectedEntries.map(entry => (
                <li
                  key={`${entry.batchId}:${entry.entryId}`}
                  className="flex flex-col gap-2 rounded-md border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="font-mono text-xs">
                    {entry.document.documentType} / {entry.document.documentId}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handlePrepareRejectedEntry(entry)}
                  >
                    Prepare again
                  </Button>
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {status && (
        <Alert>
          <AlertTitle>Recovery status</AlertTitle>
          <AlertDescription>{status}</AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertTitle>Recovery blocked</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </>
  );
}
