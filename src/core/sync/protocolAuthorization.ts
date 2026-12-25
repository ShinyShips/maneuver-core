import type { CleanupCapabilityProjection } from './datasetOverview';
import type { OfficialSyncProtocolRuntime } from './officialSyncProtocol';
import type { JoinedDeviceIdentity } from './types';

interface ProtocolAuthorizationSnapshot {
  authorizationDevice?: JoinedDeviceIdentity;
  authorizationCapability?: CleanupCapabilityProjection;
}

/** Returns the authorized device so callers can attribute the action to it. */
export function assertCleanupAuthorization(
  snapshot: ProtocolAuthorizationSnapshot,
  deviceId: string,
  runtime: Pick<OfficialSyncProtocolRuntime, 'now'>
): JoinedDeviceIdentity {
  const capability = snapshot.authorizationCapability;
  if (
    !snapshot.authorizationDevice ||
    snapshot.authorizationDevice.revokedAt !== undefined ||
    !capability ||
    capability.revokedAt !== undefined ||
    (capability.expiresAt !== undefined && capability.expiresAt <= runtime.now())
  ) {
    throw new Error(`Remote sync device ${deviceId} does not have cleanup authority.`);
  }
  return snapshot.authorizationDevice;
}
