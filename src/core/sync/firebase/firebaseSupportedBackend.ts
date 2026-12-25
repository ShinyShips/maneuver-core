import type { SupportedRemoteSyncBackend } from '../supportedRemoteSyncBackend';
import {
  createFirebaseCleanupDeviceClient,
  createFirebaseScoutRemoteSyncClient,
  disconnectFirebaseScoutRemoteSyncSession,
} from './firebaseRemoteSyncAdapter';
import {
  decodeFirebaseBackendConnection,
  decodeFirebaseCleanupProvisioningArtifact,
  decodeFirebaseJoinArtifact,
  firebaseConfigFromBackendConnection,
  firebaseConnectionsMatch,
  FIREBASE_REMOTE_SYNC_ADAPTER_ID,
} from './firebaseArtifactCodec';

export const firebaseSupportedRemoteSyncBackend: SupportedRemoteSyncBackend = {
  adapterId: FIREBASE_REMOTE_SYNC_ADAPTER_ID,
  decodeJoinArtifact: decodeFirebaseJoinArtifact,
  decodeCleanupProvisioningArtifact: decodeFirebaseCleanupProvisioningArtifact,
  decodeStoredConnection(value) {
    return decodeFirebaseBackendConnection(value);
  },
  createScoutClient(connection) {
    return createFirebaseScoutRemoteSyncClient(firebaseConfigFromBackendConnection(connection));
  },
  createCleanupDeviceClient(connection) {
    return createFirebaseCleanupDeviceClient(firebaseConfigFromBackendConnection(connection));
  },
  connectionsMatch: firebaseConnectionsMatch,
  disconnect(connection) {
    return disconnectFirebaseScoutRemoteSyncSession(
      firebaseConfigFromBackendConnection(connection)
    );
  },
};
