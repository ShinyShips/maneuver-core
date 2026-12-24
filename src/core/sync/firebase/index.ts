export {
  createFirebaseCleanupDeviceClient,
  createFirebaseDatasetOperatorClient,
  createFirebaseScoutRemoteSyncClient,
} from './firebaseRemoteSyncAdapter';
export { createFirebaseUtilitiesBackend } from './firebaseUtilitiesBackend';
export type { FirebaseOperatorSession, FirebaseUtilitiesBackend } from './firebaseUtilitiesBackend';

export {
  createFirebaseBackendConnection,
  decodeFirebaseBackendConnection,
  decodeFirebaseCleanupProvisioningArtifact,
  decodeFirebaseJoinArtifact,
  firebaseConfigFromBackendConnection,
  serializeFirebaseCleanupProvisioningArtifact,
  serializeFirebaseJoinArtifact,
} from './firebaseArtifactCodec';
export {
  getFirebaseRemoteSyncConfigFromEnv,
  isFirebaseRemoteSyncConfigured,
} from './remoteSyncFirebaseConfig';

export type {
  FirebaseRemoteSyncConfig,
  FirebaseRemoteSyncEnv,
  RemoteSyncFirebaseProjectConfig,
} from './remoteSyncFirebaseConfig';
