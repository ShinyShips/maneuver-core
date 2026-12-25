import { parseDatasetCleanupProvisioningArtifact } from './remoteSyncCleanup';
import { createCleanupDeviceClientForConnection } from './remoteSyncClientFactory';
import { clearRemoteSyncConnection, type RemoteSyncConnection } from './remoteSyncConnection';
import {
  getSupportedRemoteSyncBackend,
  type CleanupProvisioningInvitation,
} from './supportedRemoteSyncBackend';
import type { CleanupDeviceClient, CleanupAuthorityGrant } from './types';

export async function provisionCleanupAuthorityFromArtifact(
  connection: RemoteSyncConnection,
  rawArtifact: string,
  adapterOverride?: CleanupDeviceClient
): Promise<CleanupAuthorityGrant> {
  const parsed = parseDatasetCleanupProvisioningArtifact(rawArtifact);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }

  const artifact = parsed.artifact;
  if (!cleanupProvisioningArtifactMatchesConnection(connection, artifact)) {
    throw new Error('Cleanup provisioning artifact does not match this joined device.');
  }

  const adapter = adapterOverride ?? createCleanupDeviceClientForConnection(connection);
  return adapter.provisionCleanupAuthority({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    credentialId: artifact.cleanupCredentialId,
    credentialSecret: artifact.cleanupCredentialSecret,
    credentialExpiresAt: artifact.cleanupCredentialExpiresAt,
  });
}

export async function disconnectJoinedRemoteSyncDevice(
  connection: RemoteSyncConnection,
  adapterOverride?: CleanupDeviceClient
): Promise<void> {
  const adapter = adapterOverride ?? createCleanupDeviceClientForConnection(connection);
  await adapter.deprovisionCleanupAuthority({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
  });
  await getSupportedRemoteSyncBackend().disconnect?.(connection.supportedBackend);
  clearRemoteSyncConnection();
}

function cleanupProvisioningArtifactMatchesConnection(
  connection: RemoteSyncConnection,
  artifact: CleanupProvisioningInvitation
): boolean {
  return (
    artifact.datasetId === connection.datasetId &&
    artifact.provisionedDeviceId === connection.deviceId &&
    getSupportedRemoteSyncBackend().connectionsMatch(
      artifact.supportedBackend,
      connection.supportedBackend
    )
  );
}
