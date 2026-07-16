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
import { createRemoteSyncAdapterForConnection } from '@/core/sync/remoteSyncAdapterFactory';
import type { RemoteSyncConnection } from '@/core/sync/remoteSyncConnection';
import type {
  RejoinRecoveryBatch,
  RejoinRecoveryDecision,
  RejoinRecoveryPreview,
} from '@/core/sync/types';
import { PostRejoinRecoveryPanel } from './PostRejoinRecoveryPanel';
import { RejoinRecoveryReviewPanel } from './RejoinRecoveryReviewPanel';

export interface RejoinRecoveryWorkspaceProps {
  connection: RemoteSyncConnection;
  cleanupCapable: boolean;
}

export function RejoinRecoveryWorkspace({
  connection,
  cleanupCapable,
}: RejoinRecoveryWorkspaceProps) {
  const [preparedRecovery, setPreparedRecovery] = useState<PreparedPostRejoinRecoveryBatch | null>(
    null
  );
  const [batches, setBatches] = useState<RejoinRecoveryBatch[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [preview, setPreview] = useState<RejoinRecoveryPreview | null>(null);
  const [rejectedEntries, setRejectedEntries] = useState<RejectedRejoinRecoveryEntry[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshReview = useCallback(async () => {
    if (!cleanupCapable) {
      setBatches([]);
      setPreview(null);
      setSelectedBatchId('');
      return;
    }

    const adapter = createRemoteSyncAdapterForConnection(connection);
    const nextBatches = await adapter.listRejoinRecoveryBatches({
      datasetId: connection.datasetId,
      deviceId: connection.deviceId,
    });
    setBatches(nextBatches);
    const nextSelectedBatchId = nextBatches.some(batch => batch.batchId === selectedBatchId)
      ? selectedBatchId
      : (nextBatches[0]?.batchId ?? '');
    setSelectedBatchId(nextSelectedBatchId);
    setPreview(
      nextSelectedBatchId
        ? await adapter.previewRejoinRecoveryBatch({
            datasetId: connection.datasetId,
            deviceId: connection.deviceId,
            batchId: nextSelectedBatchId,
          })
        : null
    );
  }, [cleanupCapable, connection, selectedBatchId]);

  const refreshOriginatingDeviceStatus = useCallback(async () => {
    await refreshPostRejoinRecoveryBatchStatus(createRemoteSyncAdapterForConnection(connection));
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
    void refreshReview().catch(reviewError =>
      setError(
        reviewError instanceof Error ? reviewError.message : 'Recovery batches could not be loaded.'
      )
    );
  }, [refreshReview]);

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
      const batch = await submitPostRejoinRecoveryBatch(
        createRemoteSyncAdapterForConnection(connection),
        preparedRecovery ?? undefined
      );
      setPreparedRecovery(null);
      setStatus(
        `Submitted ${batch.entries.length} local entr${batch.entries.length === 1 ? 'y' : 'ies'} for privileged review.`
      );
      await refreshOriginatingDeviceStatus();
      await refreshReview();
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

  const handleDecision = async (decision: RejoinRecoveryDecision) => {
    if (!selectedBatchId) {
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await createRemoteSyncAdapterForConnection(connection).reviewRejoinRecoveryBatch({
        datasetId: connection.datasetId,
        deviceId: connection.deviceId,
        batchId: selectedBatchId,
        decisions: [decision],
      });
      setStatus('Recovery entry decision saved.');
      await refreshOriginatingDeviceStatus();
      await refreshReview();
    } catch (decisionError) {
      setError(
        decisionError instanceof Error
          ? decisionError.message
          : 'Recovery entry decision could not be saved.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleReconsideration = async (entryId: string) => {
    if (!selectedBatchId) {
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await createRemoteSyncAdapterForConnection(connection).reconsiderRejectedRejoinEntries({
        datasetId: connection.datasetId,
        deviceId: connection.deviceId,
        batchId: selectedBatchId,
        entryIds: [entryId],
      });
      setStatus('Held recovery entry returned to pending review.');
      await refreshOriginatingDeviceStatus();
      await refreshReview();
    } catch (reconsiderationError) {
      setError(
        reconsiderationError instanceof Error
          ? reconsiderationError.message
          : 'Held recovery entry could not be reconsidered.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePrepareRejectedEntry = (entry: RejectedRejoinRecoveryEntry) => {
    setError(null);
    try {
      setPreparedRecovery(prepareRejectedRejoinRecoveryEntries(entry.batchId, [entry.entryId]));
      setStatus('Held recovery entry prepared for a new privileged review submission.');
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
              Reviewers kept these entries out of normal shared state. They remain in a separate
              local holding area until you intentionally prepare one for another privileged review.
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
      {cleanupCapable && (
        <RejoinRecoveryReviewPanel
          batches={batches}
          selectedBatchId={selectedBatchId}
          preview={preview}
          busy={busy}
          onSelectBatch={setSelectedBatchId}
          onDecision={decision => void handleDecision(decision)}
          onReconsider={entryId => void handleReconsideration(entryId)}
        />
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
