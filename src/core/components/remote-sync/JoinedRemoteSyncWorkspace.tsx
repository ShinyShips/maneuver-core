import { RestoreReviewPanel } from './RestoreReviewPanel';
import { PreservedRestoreEdits } from './PreservedRestoreEdits';
import { BackupDownload } from './BackupDownload';
import { createCleanupDeviceClientForConnection } from '@/core/sync/remoteSyncClientFactory';
import { DeviceMaintenance } from './DeviceMaintenance';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { useJoinedDatasetOverview } from '@/core/hooks/useJoinedDatasetOverview';
import { useRemoteSyncConnection } from '@/core/hooks/useRemoteSyncConnection';
import { JoinedDatasetOverviewPanel } from './JoinedDatasetOverviewPanel';
import { JoinedDatasetSessionWorkspace } from './JoinedDatasetSessionWorkspace';
import { RecentSyncChangesPanel } from './RecentSyncChangesPanel';
import { RejoinRecoveryWorkspace } from './RejoinRecoveryWorkspace';

export default function JoinedRemoteSyncWorkspace() {
  const { connection } = useRemoteSyncConnection();
  const datasetOverview = useJoinedDatasetOverview(connection);

  if (!connection) {
    return null;
  }

  return (
    <>
      <p className="max-w-2xl text-sm text-muted-foreground md:text-base">
        Reports are sent and received automatically while you’re online. Tap Sync now to do it right
        away. You can keep scouting offline.
      </p>

      <PreservedRestoreEdits
        key={JSON.stringify([connection.datasetId, connection.deviceId])}
        datasetId={connection.datasetId}
        deviceId={connection.deviceId}
      />
      <JoinedDatasetSessionWorkspace
        connection={connection}
        onDatasetChanged={datasetOverview.refresh}
      />
      <RecentSyncChangesPanel
        connection={connection}
        devices={
          datasetOverview.overview?.datasetId === connection.datasetId
            ? datasetOverview.overview.joinedDevices
            : undefined
        }
      />

      {datasetOverview.overview?.datasetId === connection.datasetId &&
        datasetOverview.overview.cleanupCapableDevices.some(
          device => device.deviceId === connection.deviceId
        ) && (
          <>
            <details className="rounded-xl border bg-card p-4">
              <summary className="mb-2 cursor-pointer font-semibold">Back up team data</summary>
              <BackupDownload
                key={connection.datasetId}
                capture={async () => {
                  const client = createCleanupDeviceClientForConnection(connection);
                  if (!client.captureBackup)
                    throw new Error('Backup is unavailable for this connection.');
                  return client.captureBackup(connection.datasetId);
                }}
              />
            </details>
            <details className="rounded-xl border bg-card p-4">
              <summary className="mb-2 cursor-pointer font-semibold">
                Review restore conflicts
              </summary>
              <RestoreReviewPanel
                key={connection.datasetId}
                datasetId={connection.datasetId}
                client={() => createCleanupDeviceClientForConnection(connection).reviews}
              />
            </details>
            <DeviceMaintenance
              key={connection.deviceId}
              connection={connection}
              devices={datasetOverview.overview.joinedDevices}
              refresh={datasetOverview.refresh}
            />
          </>
        )}

      {datasetOverview.loading && !datasetOverview.overview && (
        <Alert>
          <AlertTitle>Checking your team space</AlertTitle>
          <AlertDescription>Getting the latest activity from your team.</AlertDescription>
        </Alert>
      )}
      {datasetOverview.error && (
        <Alert variant="destructive">
          <AlertTitle>Can’t load team activity</AlertTitle>
          <AlertDescription>
            You can still scout on this device. Check your connection and tap Sync now to try again.
            <details>
              <summary className="cursor-pointer">Show error details</summary>
              {datasetOverview.error}
            </details>
          </AlertDescription>
        </Alert>
      )}
      {datasetOverview.overview && (
        <JoinedDatasetOverviewPanel
          localDeviceId={connection.deviceId}
          overview={datasetOverview.overview}
        />
      )}

      <RejoinRecoveryWorkspace connection={connection} />
    </>
  );
}
