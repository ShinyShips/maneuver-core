import { useState } from 'react';
import type { RemoteSyncConnection } from '@/core/sync/remoteSyncConnection';
import type { JoinedDeviceSummary } from '@/core/sync/types';
import { createCleanupDeviceClientForConnection } from '@/core/sync/remoteSyncClientFactory';
import {
  deleteInBatches,
  parseCanonicalCleanupTargets,
  type CleanupProgress,
} from '@/core/sync/parseCanonicalCleanupTargets';
import { MaintenanceControls } from './MaintenanceControls';

export function DeviceMaintenance({
  connection,
  devices,
  refresh,
}: {
  connection: RemoteSyncConnection;
  devices: JoinedDeviceSummary[];
  refresh(): void;
}) {
  const { datasetId, deviceId, datasetName } = connection;
  const [cleanupProgress, setProgress] = useState<CleanupProgress>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [cleanupTargetsText, setTargets] = useState('');
  const [cleanupReason, setReason] = useState('');
  const [cleanupAcknowledged, confirmDeletion] = useState(false);
  const [revocationTargetDeviceId, setTarget] = useState('');
  const [revocationAcknowledged, confirmDisconnect] = useState(false);
  const joinedDevices = devices.filter(device => device.deviceId !== deviceId);
  async function run(action: 'delete' | 'disconnect') {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const client = createCleanupDeviceClientForConnection(connection);
      if (action === 'delete') {
        if (!cleanupAcknowledged || !cleanupReason.trim()) return;
        await deleteInBatches(
          parseCanonicalCleanupTargets(cleanupTargetsText),
          targets =>
            client.cleanupCanonicalDocuments({
              datasetId,
              deviceId,
              targets,
              reason: cleanupReason.trim(),
            }),
          (progress, remaining) => {
            setProgress(progress);
            setTargets(remaining);
            confirmDeletion(false);
          }
        );
        setReason('');
        setMessage('Records deleted. Tap Sync now to update this device.');
      } else {
        if (
          !revocationAcknowledged ||
          !joinedDevices.some(d => d.deviceId === revocationTargetDeviceId)
        )
          return;
        await client.revokeJoinedDevice({
          datasetId,
          actorDeviceId: deviceId,
          targetDeviceId: revocationTargetDeviceId,
        });
        setTarget('');
        confirmDisconnect(false);
        setMessage('Device disconnected.');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Check your connection and permissions.');
    } finally {
      setProgress(undefined);
      setBusy(false);
      refresh();
    }
  }
  return (
    <details className="rounded-xl border bg-card p-4">
      <summary className="cursor-pointer font-semibold">
        Delete records or disconnect devices
      </summary>
      <div className="mt-4 space-y-5">
        <MaintenanceControls
          datasetId={datasetId}
          datasetName={datasetName}
          busy={busy}
          state={{
            joinedDevices,
            cleanupProgress,
            cleanupTargetsText,
            cleanupReason,
            cleanupAcknowledged,
            revocationTargetDeviceId,
            revocationAcknowledged,
          }}
          actions={{
            listCleanupRecords: async id => {
              const list = createCleanupDeviceClientForConnection(connection).listCleanupRecords;
              if (!list) throw new Error('This connection does not support browsing team records.');
              return list(id);
            },
            onCleanupTargetsTextChange: v => {
              setTargets(v);
              confirmDeletion(false);
            },
            onCleanupReasonChange: setReason,
            onCleanupAcknowledgedChange: confirmDeletion,
            onCleanupCanonicalDocuments: () => void run('delete'),
            onRevocationTargetDeviceIdChange: v => {
              setTarget(v);
              confirmDisconnect(false);
            },
            onRevocationAcknowledgedChange: confirmDisconnect,
            onRevokeDevice: () => void run('disconnect'),
          }}
        />
        {message && <p role="status">{message}</p>}
      </div>
    </details>
  );
}
