import type { RemoteSyncConnection } from './remoteSyncConnection';
import { clearRemoteSyncConnection, loadRemoteSyncConnection } from './remoteSyncConnection';
import { RemoteSyncDeviceRevokedError } from './remoteSyncErrors';
import { canonicalDocumentQueue } from './canonicalDocumentQueue';
import { captureRejoinRecoveryContext } from './rejoinRecoveryPreparation';

export function disconnectRemoteSyncDeviceIfRevoked(
  error: unknown,
  connection: RemoteSyncConnection
): boolean {
  if (!(error instanceof RemoteSyncDeviceRevokedError)) {
    return false;
  }

  captureRejoinRecoveryContext(connection);
  canonicalDocumentQueue.discardDevice(connection.datasetId, connection.deviceId);
  const currentConnection = loadRemoteSyncConnection();
  if (
    currentConnection?.datasetId === connection.datasetId &&
    currentConnection.deviceId === connection.deviceId
  ) {
    clearRemoteSyncConnection();
  }
  return true;
}
