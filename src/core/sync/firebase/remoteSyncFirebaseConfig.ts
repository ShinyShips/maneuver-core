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
  readonly DEV?: boolean;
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
  return getFirebaseRemoteSyncConfigFromEnv(env) !== null;
}

export function getFirebaseRemoteSyncConfigFromEnv(
  env: FirebaseRemoteSyncEnv = getDefaultEnv()
): FirebaseRemoteSyncConfig | null {
  const projectId = env.VITE_FIREBASE_PROJECT_ID;

  if (!projectId) {
    return null;
  }

  const emulatorRequested = [
    env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST,
    env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT,
    env.VITE_FIREBASE_AUTH_EMULATOR_HOST,
    env.VITE_FIREBASE_AUTH_EMULATOR_PORT,
  ].some(Boolean);

  const firebase: FirebaseOptions & RemoteSyncFirebaseProjectConfig = {
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId,
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  };

  // Never silently redirect a partially configured test setup to a live database.
  if (!emulatorRequested) {
    if (!firebase.apiKey || firebase.apiKey === 'local-dev-api-key' || !firebase.appId || !firebase.authDomain) {
      return null;
    }
    return { firebase };
  }
  if (!env.DEV || !import.meta.env.DEV) return null;

  const emulatorPort = Number(env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT);
  const authEmulatorPort = Number(env.VITE_FIREBASE_AUTH_EMULATOR_PORT);
  if (
    !env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST ||
    !env.VITE_FIREBASE_AUTH_EMULATOR_HOST ||
    ![emulatorPort, authEmulatorPort].every(port => Number.isInteger(port) && port > 0 && port <= 65535)
  ) return null;

  return {
    firebase: {
      ...firebase,
      apiKey: firebase.apiKey || 'local-dev-api-key',
      appId: firebase.appId || `maneuver-${projectId}`,
    },
    firestoreEmulator: { host: env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST, port: emulatorPort },
    authEmulator: { host: env.VITE_FIREBASE_AUTH_EMULATOR_HOST, port: authEmulatorPort },
  };
}

function getDefaultEnv(): FirebaseRemoteSyncEnv {
  return (import.meta.env ?? {}) as FirebaseRemoteSyncEnv;
}
