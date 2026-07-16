import { useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { useRemoteSyncRuntime } from '@/core/contexts/RemoteSyncRuntimeContext';
import { parseCleanupDocumentTargets } from '@/core/sync/remoteSyncCleanup';
import { provisionCleanupAuthorityFromArtifact } from '@/core/sync/remoteSyncCleanupWorkflow';
import { createRemoteSyncAdapterForConnection } from '@/core/sync/remoteSyncAdapterFactory';
import type { RemoteSyncConnection } from '@/core/sync/remoteSyncConnection';
import type { JoinedDatasetOverview } from '@/core/sync/types';
import { CleanupAuthorityPanel } from './CleanupAuthorityPanel';

export interface CleanupAuthorityWorkspaceProps {
  connection: RemoteSyncConnection;
  datasetOverview: JoinedDatasetOverview | null;
  cleanupCapable: boolean;
  onDatasetChanged(): Promise<void> | void;
}

export function CleanupAuthorityWorkspace({
  connection,
  datasetOverview,
  cleanupCapable,
  onDatasetChanged,
}: CleanupAuthorityWorkspaceProps) {
  const { runNow } = useRemoteSyncRuntime();
  const [provisioningArtifact, setProvisioningArtifact] = useState('');
  const [cleanupTargets, setCleanupTargets] = useState('');
  const [cleanupReason, setCleanupReason] = useState('');
  const [revocationTargetDeviceId, setRevocationTargetDeviceId] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleProvision = async () => {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await provisionCleanupAuthorityFromArtifact(connection, provisioningArtifact);
      setProvisioningArtifact('');
      setStatus('This device is now cleanup capable.');
      await onDatasetChanged();
    } catch (provisionError) {
      setError(
        provisionError instanceof Error
          ? provisionError.message
          : 'Cleanup authority could not be provisioned.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCleanup = async () => {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const targets = parseCleanupDocumentTargets(cleanupTargets);
      if (targets.length === 0) {
        throw new Error('Enter at least one shared document target.');
      }

      const result = await createRemoteSyncAdapterForConnection(
        connection
      ).cleanupCanonicalDocuments({
        datasetId: connection.datasetId,
        deviceId: connection.deviceId,
        targets,
        ...(cleanupReason.trim() ? { reason: cleanupReason.trim() } : {}),
      });
      await runNow();
      setCleanupTargets('');
      setCleanupReason('');
      setStatus(
        `Deleted ${result.cleanedDocuments.length} shared document${result.cleanedDocuments.length === 1 ? '' : 's'} with attributed replicated tombstones.`
      );
      await onDatasetChanged();
    } catch (cleanupError) {
      setError(
        cleanupError instanceof Error
          ? cleanupError.message
          : 'Destructive replicated cleanup failed.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeDevice = async () => {
    if (!revocationTargetDeviceId) {
      return;
    }

    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const target = datasetOverview?.joinedDevices.find(
        device => device.deviceId === revocationTargetDeviceId
      );
      await createRemoteSyncAdapterForConnection(connection).revokeJoinedDevice({
        datasetId: connection.datasetId,
        actorDeviceId: connection.deviceId,
        targetDeviceId: revocationTargetDeviceId,
      });
      setRevocationTargetDeviceId('');
      setStatus(
        `${target?.displayName ?? 'The selected device'} was revoked. Reauthorization requires the normal join flow.`
      );
      await onDatasetChanged();
    } catch (revocationError) {
      setError(
        revocationError instanceof Error ? revocationError.message : 'Device revocation failed.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <CleanupAuthorityPanel
        cleanupCapable={cleanupCapable}
        currentDeviceId={connection.deviceId}
        joinedDevices={datasetOverview?.joinedDevices ?? []}
        revocationTargetDeviceId={revocationTargetDeviceId}
        cleanupProvisioningArtifactText={provisioningArtifact}
        cleanupTargetsText={cleanupTargets}
        cleanupReason={cleanupReason}
        busy={busy}
        onCleanupProvisioningArtifactTextChange={setProvisioningArtifact}
        onCleanupTargetsTextChange={setCleanupTargets}
        onCleanupReasonChange={setCleanupReason}
        onRevocationTargetDeviceIdChange={setRevocationTargetDeviceId}
        onProvision={() => void handleProvision()}
        onCleanup={() => void handleCleanup()}
        onRevokeDevice={() => void handleRevokeDevice()}
      />

      {status && (
        <Alert>
          <AlertTitle>Cleanup status</AlertTitle>
          <AlertDescription>{status}</AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertTitle>Cleanup blocked</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </>
  );
}
