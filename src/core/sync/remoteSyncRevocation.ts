import type { RemoteSyncConnection } from './remoteSyncConnection';
import { clearRemoteSyncConnection, loadRemoteSyncConnection } from './remoteSyncConnection';
import { RemoteSyncDeviceRevokedError } from './remoteSyncErrors';
import { canonicalDocumentQueue } from './canonicalDocumentQueue';
import { captureRejoinRecoveryContext } from './rejoinRecoveryPreparation';

export async function disconnectRemoteSyncDeviceIfRevoked(
  error: unknown,
  connection: RemoteSyncConnection
): Promise<boolean> {
  if (!(error instanceof RemoteSyncDeviceRevokedError)) {
    return false;
  }

  await captureRejoinRecoveryContext(connection);
  const currentConnection = loadRemoteSyncConnection();
  if (
    currentConnection?.datasetId === connection.datasetId &&
    currentConnection.deviceId === connection.deviceId
  ) {
    clearRemoteSyncConnection();
  }
  // Something may have been queued during the first capture. Nothing leaves the queue uncaptured.
  let captured = await captureRejoinRecoveryContext(connection);
  while (captured.length) {
    await canonicalDocumentQueue.acknowledgeUnchanged(captured);
    captured = await captureRejoinRecoveryContext(connection);
  }
  return true;
}
