import type { CleanupCapabilityProjection } from './datasetOverview';
import type { DatasetMutationLock, OfficialSyncProtocolRuntime } from './officialSyncProtocol';
import type { JoinedDeviceIdentity } from './types';

/** Internal policy selected by capability-specific entry points, never by a missing device ID. */
export type ProtocolAuthorization =
  | { kind: 'cleanup-device'; deviceId: string }
  | { kind: 'server-local' };

interface ProtocolAuthorizationSnapshot {
  activeDatasetMutation?: DatasetMutationLock;
  authorizationDevice?: JoinedDeviceIdentity;
  authorizationCapability?: CleanupCapabilityProjection;
}

export function cleanupAuthorizationDeviceId(
  authorization: ProtocolAuthorization
): string | undefined {
  return authorization.kind === 'cleanup-device' ? authorization.deviceId : undefined;
}

/** Store requests name the device records to read; policy still requires an explicit mode. */
export function cleanupAuthorizationRequest(authorization: ProtocolAuthorization): {
  authorizationDeviceId?: string;
} {
  return authorization.kind === 'cleanup-device'
    ? { authorizationDeviceId: authorization.deviceId }
    : {};
}

export function assertCleanupAuthorization(
  snapshot: ProtocolAuthorizationSnapshot,
  datasetId: string,
  authorization: ProtocolAuthorization,
  runtime: Pick<OfficialSyncProtocolRuntime, 'now'>,
  operation: 'read' | 'mutation' = 'mutation'
): void {
  if (operation === 'mutation') {
    assertDatasetMutationAvailable(snapshot.activeDatasetMutation, datasetId);
  }
  if (authorization.kind === 'server-local') return;

  const capability = snapshot.authorizationCapability;
  if (
    !snapshot.authorizationDevice ||
    snapshot.authorizationDevice.revokedAt !== undefined ||
    !capability ||
    capability.revokedAt !== undefined ||
    (capability.expiresAt !== undefined && capability.expiresAt <= runtime.now())
  ) {
    throw new Error(
      `Remote sync device ${authorization.deviceId} does not have cleanup authority.`
    );
  }
}

export function assertDatasetMutationAvailable(
  mutation: DatasetMutationLock | undefined,
  datasetId: string
): void {
  if (mutation) {
    throw new Error(
      `Remote sync dataset ${datasetId} has a ${datasetMutationLabel(mutation)} running.`
    );
  }
}

export function datasetMutationLabel(kind: DatasetMutationLock): string {
  return kind === 'restore' ? 'recovery action' : 'membership reset';
}
