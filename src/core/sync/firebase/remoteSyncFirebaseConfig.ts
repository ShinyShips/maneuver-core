import type { FirebaseOptions } from 'firebase/app';

export interface RemoteSyncFirebaseProjectConfig {
  apiKey?: string;
  authDomain?: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}

export interface FirebaseRemoteSyncEnv {
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET?: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  readonly VITE_FIREBASE_FIRESTORE_EMULATOR_HOST?: string;
  readonly VITE_FIREBASE_FIRESTORE_EMULATOR_PORT?: string;
  readonly VITE_FIREBASE_AUTH_EMULATOR_HOST?: string;
  readonly VITE_FIREBASE_AUTH_EMULATOR_PORT?: string;
}

export interface FirebaseRemoteSyncConfig {
  firebase: RemoteSyncFirebaseProjectConfig;
  /** Override when a caller has already initialized and authenticated a named app. */
  appName?: string;
  firestoreEmulator?: {
    host: string;
    port: number;
  };
  authEmulator?: {
    host: string;
    port: number;
  };
}

export function isFirebaseRemoteSyncConfigured(
  env: FirebaseRemoteSyncEnv = getDefaultEnv()
): boolean {
  return Boolean(env.VITE_FIREBASE_PROJECT_ID);
}

export function getFirebaseRemoteSyncConfigFromEnv(
  env: FirebaseRemoteSyncEnv = getDefaultEnv()
): FirebaseRemoteSyncConfig | null {
  const projectId = env.VITE_FIREBASE_PROJECT_ID;

  if (!projectId) {
    return null;
  }

  const firebase: FirebaseOptions & RemoteSyncFirebaseProjectConfig = {
    apiKey: env.VITE_FIREBASE_API_KEY || 'local-dev-api-key',
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId,
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: env.VITE_FIREBASE_APP_ID || `maneuver-${projectId}`,
  };

  const emulatorPort = Number(env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT);
  const firestoreEmulator =
    env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST && Number.isFinite(emulatorPort)
      ? {
          host: env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST,
          port: emulatorPort,
        }
      : undefined;

  const authEmulatorPort = Number(env.VITE_FIREBASE_AUTH_EMULATOR_PORT);
  const authEmulator =
    env.VITE_FIREBASE_AUTH_EMULATOR_HOST && Number.isFinite(authEmulatorPort)
      ? {
          host: env.VITE_FIREBASE_AUTH_EMULATOR_HOST,
          port: authEmulatorPort,
        }
      : undefined;

  return {
    firebase,
    firestoreEmulator,
    authEmulator,
  };
}

function getDefaultEnv(): FirebaseRemoteSyncEnv {
  return (import.meta.env ?? {}) as FirebaseRemoteSyncEnv;
}
