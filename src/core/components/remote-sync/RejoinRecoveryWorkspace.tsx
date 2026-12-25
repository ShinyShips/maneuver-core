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
            : 'We couldn’t load the work saved on this device.'
        )
      );
  }, [connection]);

  useEffect(() => {
    void refreshOriginatingDeviceStatus().catch(statusError =>
      setError(
        statusError instanceof Error
          ? statusError.message
          : 'We couldn’t check whether your work was approved.'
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
      setPreparedRecovery(
        remaining?.datasetId === connection.datasetId
          ? await preparePostRejoinRecoveryBatch()
          : null
      );
      const entryCount = batches.reduce((count, batch) => count + batch.entries.length, 0);
      setStatus(
        `Sent ${entryCount} entr${entryCount === 1 ? 'y' : 'ies'} to your scouting lead for review.`
      );
      await refreshOriginatingDeviceStatus();
    } catch (submissionError) {
      setError(
        submissionError instanceof Error
          ? submissionError.message
          : 'We couldn’t send your work for review.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePrepareRejectedEntry = (entry: RejectedRejoinRecoveryEntry) => {
    setError(null);
    try {
      setPreparedRecovery(prepareRejectedRejoinRecoveryEntries(entry.batchId, [entry.entryId]));
      setStatus('Your entry is ready. Tap Send for review to try again.');
    } catch (preparationError) {
      setError(
        preparationError instanceof Error
          ? preparationError.message
          : 'We couldn’t get this entry ready to send again.'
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
          <AlertTitle>Entries set aside for later</AlertTitle>
          <AlertDescription className="space-y-3">
            <p>
              Your scouting lead set these entries aside. They’re still on this device. Choose an
              entry below if you want to send it for review again.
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
                    Get ready to resend
                  </Button>
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {status && (
        <Alert>
          <AlertTitle>Review update</AlertTitle>
          <AlertDescription>{status}</AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertTitle>Couldn’t finish the review request</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </>
  );
}
