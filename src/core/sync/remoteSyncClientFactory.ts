import type { RemoteSyncConnection } from './remoteSyncConnection';
import { getSupportedRemoteSyncBackend } from './supportedRemoteSyncBackend';
import type { CleanupDeviceClient, ScoutRemoteSyncClient } from './types';

export function createScoutRemoteSyncClientForConnection(
  connection: RemoteSyncConnection
): ScoutRemoteSyncClient {
  return getSupportedRemoteSyncBackend().createScoutClient(connection.supportedBackend);
}

export function createCleanupDeviceClientForConnection(
  connection: RemoteSyncConnection
): CleanupDeviceClient {
  return getSupportedRemoteSyncBackend().createCleanupDeviceClient(connection.supportedBackend);
}
