import { FIREBASE_REMOTE_SYNC_ADAPTER_ID } from './firebaseArtifactCodec';
import type { FirebaseRemoteSyncConfig } from './remoteSyncFirebaseConfig';

const FIREBASE_RECOVERY_DEPLOYMENT_FINGERPRINT_VERSION = 1;

/**
 * Identifies the Firebase data/auth deployment targeted by a Recovery agent.
 * Local Firebase app metadata and public client credentials are intentionally excluded.
 */
export async function createFirebaseRecoveryDeploymentFingerprint(
  config: FirebaseRemoteSyncConfig
): Promise<string> {
  const projectId = config.firebase.projectId.trim();
  if (!projectId) {
    throw new Error('Firebase Recovery deployment fingerprint requires a project ID.');
  }

  const canonicalIdentity = JSON.stringify([
    FIREBASE_RECOVERY_DEPLOYMENT_FINGERPRINT_VERSION,
    FIREBASE_REMOTE_SYNC_ADAPTER_ID,
    projectId,
    deploymentTarget(config.firestoreEmulator),
    deploymentTarget(config.authEmulator),
  ]);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('This environment cannot fingerprint the Firebase Recovery deployment.');
  }
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(canonicalIdentity));
  return `firebase-recovery-v${FIREBASE_RECOVERY_DEPLOYMENT_FINGERPRINT_VERSION}:${[
    ...new Uint8Array(digest),
  ]
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('')}`;
}

function deploymentTarget(
  emulator: FirebaseRemoteSyncConfig['firestoreEmulator'] | FirebaseRemoteSyncConfig['authEmulator']
): readonly ['hosted'] | readonly ['emulator', string, number] {
  if (!emulator) {
    return ['hosted'];
  }
  return ['emulator', emulator.host.trim().toLowerCase(), emulator.port];
}
