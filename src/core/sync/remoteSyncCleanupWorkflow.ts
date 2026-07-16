import { parseDatasetCleanupProvisioningArtifact } from './remoteSyncCleanup';
import { createRemoteSyncAdapterForConnection } from './remoteSyncAdapterFactory';
import { clearRemoteSyncConnection, type RemoteSyncConnection } from './remoteSyncConnection';
import type {
  CleanupAuthorityGrant,
  DatasetCleanupProvisioningArtifact,
  RemoteSyncClientAdapter,
} from './types';

type CleanupProvisioningAdapter = Pick<RemoteSyncClientAdapter, 'provisionCleanupAuthority'>;
type CleanupDeprovisioningAdapter = Pick<RemoteSyncClientAdapter, 'deprovisionCleanupAuthority'>;

export async function provisionCleanupAuthorityFromArtifact(
  connection: RemoteSyncConnection,
  rawArtifact: string,
  adapterOverride?: CleanupProvisioningAdapter
): Promise<CleanupAuthorityGrant> {
  const parsed = parseDatasetCleanupProvisioningArtifact(rawArtifact);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }

  const artifact = parsed.artifact;
  if (!cleanupProvisioningArtifactMatchesConnection(connection, artifact)) {
    throw new Error('Cleanup provisioning artifact does not match this joined device.');
  }

  const adapter = adapterOverride ?? createRemoteSyncAdapterForConnection(connection);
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
  adapterOverride?: CleanupDeprovisioningAdapter
): Promise<void> {
  const adapter = adapterOverride ?? createRemoteSyncAdapterForConnection(connection);
  await adapter.deprovisionCleanupAuthority({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
  });
  clearRemoteSyncConnection();
}

function cleanupProvisioningArtifactMatchesConnection(
  connection: RemoteSyncConnection,
  artifact: DatasetCleanupProvisioningArtifact
): boolean {
  return (
    artifact.datasetId === connection.datasetId &&
    artifact.backend === connection.backend &&
    artifact.provisionedDeviceId === connection.deviceId &&
    artifact.firebase.projectId === connection.firebase.projectId
  );
}
