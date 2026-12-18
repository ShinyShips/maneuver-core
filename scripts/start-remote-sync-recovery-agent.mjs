import path from 'node:path';
import process from 'node:process';
import { randomUUID } from 'node:crypto';
import {
  applicationDefault,
  deleteApp as deleteAdminApp,
  initializeApp as initializeAdminApp,
} from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  signInWithCustomToken,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { createServer } from 'vite';

if (process.argv.includes('--help')) {
  printHelp();
  process.exit(0);
}

let vite;
let agent;
let webApp;
let adminApp;
let temporaryEmulatorUserUid;
let shuttingDown = false;

try {
  const settings = readSettings(process.env);
  const appName = `maneuver-recovery-agent-${process.pid}-${randomUUID()}`;
  const adminAppName = `${appName}-admin`;

  if (settings.authEmulator) {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = `${settings.authEmulator.host}:${settings.authEmulator.port}`;
  }

  adminApp = initializeAdminApp(
    settings.authEmulator
      ? { projectId: settings.firebase.projectId }
      : {
          credential: applicationDefault(),
          projectId: settings.firebase.projectId,
        },
    adminAppName
  );
  webApp = initializeApp(settings.firebase, appName);
  const webAuth = getAuth(webApp);
  if (settings.authEmulator) {
    connectAuthEmulator(
      webAuth,
      `http://${settings.authEmulator.host}:${settings.authEmulator.port}`,
      { disableWarnings: true }
    );
  }

  const adminAuth = getAdminAuth(adminApp);
  if (settings.authEmulator) {
    const emulatorEmail = `maneuver-recovery-${process.pid}-${randomUUID()}@example.test`;
    let emulatorPassword = `${randomUUID()}${randomUUID()}`;
    const emulatorUser = await adminAuth.createUser({
      email: emulatorEmail,
      password: emulatorPassword,
    });
    temporaryEmulatorUserUid = emulatorUser.uid;
    await adminAuth.setCustomUserClaims(emulatorUser.uid, {
      maneuverServerLocal: true,
    });
    try {
      await signInWithEmailAndPassword(webAuth, emulatorEmail, emulatorPassword);
      await webAuth.currentUser?.getIdToken(true);
    } finally {
      emulatorPassword = '';
    }
  } else {
    let customToken = await adminAuth.createCustomToken(`maneuver-server-local-${randomUUID()}`, {
      maneuverServerLocal: true,
    });
    try {
      await signInWithCustomToken(webAuth, customToken);
    } finally {
      customToken = '';
    }
  }

  vite = await createServer({
    appType: 'custom',
    configFile: false,
    logLevel: 'error',
    root: process.cwd(),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true },
  });
  const { createFirebaseServerLocalRecoveryClient } = await vite.ssrLoadModule(
    '/src/core/sync/firebase/firebaseRemoteSyncAdapter.ts'
  );
  const { createFileServerLocalSnapshotStore } = await vite.ssrLoadModule(
    '/src/core/sync/firebase/fileServerLocalSnapshotStore.ts'
  );
  const { createFirebaseRecoveryDeploymentFingerprint } = await vite.ssrLoadModule(
    '/src/core/sync/firebase/firebaseRecoveryDeploymentFingerprint.ts'
  );
  const { verifyFirebaseRestoreOwnerUid } = await vite.ssrLoadModule(
    '/src/core/sync/firebase/firebaseRestoreOwnerVerification.ts'
  );
  const { startServerLocalRecoveryAgent } = await vite.ssrLoadModule(
    '/src/core/sync/serverLocalRecoveryAgent.ts'
  );

  const verifiedRestoreOwnerUid = await verifyFirebaseRestoreOwnerUid(
    adminAuth,
    settings.restoreOwnerUid
  );
  const deploymentFingerprint = await createFirebaseRecoveryDeploymentFingerprint({
    firebase: settings.firebase,
    firestoreEmulator: settings.firestoreEmulator,
    authEmulator: settings.authEmulator,
  });

  const recoveryClient = createFirebaseServerLocalRecoveryClient(
    {
      firebase: settings.firebase,
      appName,
      firestoreEmulator: settings.firestoreEmulator,
    },
    {
      snapshotStore: createFileServerLocalSnapshotStore(settings.snapshotDirectory),
      restoreOwnerUid: verifiedRestoreOwnerUid,
    }
  );
  agent = await startServerLocalRecoveryAgent({
    client: recoveryClient,
    allowedOrigin: settings.allowedOrigin,
    deploymentFingerprint,
    port: settings.port,
    maxJsonBodyBytes: settings.maxJsonBodyBytes,
    onError(error) {
      console.error('Recovery agent operation failed locally.', error);
    },
  });

  console.log('Maneuver Server-local Recovery agent is ready.');
  console.log(`Endpoint: ${agent.endpoint}`);
  console.log(`Allowed Utilities origin: ${settings.allowedOrigin}`);
  console.log(`Bearer token: ${agent.bearerToken}`);
  console.log(`Nonce: ${agent.nonce}`);
  console.log(`Deployment fingerprint: ${agent.deploymentFingerprint}`);
  console.log(`Portable snapshots: ${settings.snapshotDirectory}`);
  console.log('Keep this terminal open. Credentials live only for this process.');

  process.once('SIGINT', () => void shutdown(0));
  process.once('SIGTERM', () => void shutdown(0));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Recovery agent failed to start.');
  await shutdown(1);
}

async function shutdown(exitCode) {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await agent?.close();
    await vite?.close();
    if (webApp) await deleteApp(webApp);
    if (temporaryEmulatorUserUid && adminApp) {
      await getAdminAuth(adminApp)
        .deleteUser(temporaryEmulatorUserUid)
        .catch(() => undefined);
      temporaryEmulatorUserUid = undefined;
    }
    if (adminApp) await deleteAdminApp(adminApp);
  } catch (error) {
    console.error('Recovery agent shutdown encountered an error.', error);
    exitCode = 1;
  }
  process.exitCode = exitCode;
}

function readSettings(env) {
  const projectId =
    env.MANEUVER_FIREBASE_PROJECT_ID ??
    env.GOOGLE_CLOUD_PROJECT ??
    env.GCLOUD_PROJECT ??
    env.VITE_FIREBASE_PROJECT_ID;
  const allowedOrigin = env.MANEUVER_RECOVERY_ALLOWED_ORIGIN;
  if (!projectId) {
    throw new Error('Set MANEUVER_FIREBASE_PROJECT_ID before starting the Recovery agent.');
  }
  if (!allowedOrigin) {
    throw new Error('Set MANEUVER_RECOVERY_ALLOWED_ORIGIN to the exact Utilities app origin.');
  }

  const authEmulator = readEmulator(
    env.MANEUVER_FIREBASE_AUTH_EMULATOR ?? env.FIREBASE_AUTH_EMULATOR_HOST,
    env.VITE_FIREBASE_AUTH_EMULATOR_HOST,
    env.VITE_FIREBASE_AUTH_EMULATOR_PORT
  );
  const firestoreEmulator = readEmulator(
    env.MANEUVER_FIRESTORE_EMULATOR ?? env.FIRESTORE_EMULATOR_HOST,
    env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST,
    env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT
  );
  const apiKey =
    env.MANEUVER_FIREBASE_API_KEY ??
    env.VITE_FIREBASE_API_KEY ??
    (authEmulator ? 'local-dev-api-key' : undefined);
  if (!apiKey) {
    throw new Error(
      'Set MANEUVER_FIREBASE_API_KEY when the Recovery agent is not using the Auth emulator.'
    );
  }

  return {
    firebase: {
      projectId,
      apiKey,
      authDomain: env.MANEUVER_FIREBASE_AUTH_DOMAIN ?? env.VITE_FIREBASE_AUTH_DOMAIN,
      storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId:
        env.MANEUVER_FIREBASE_APP_ID ??
        env.VITE_FIREBASE_APP_ID ??
        `maneuver-recovery-agent-${projectId}`,
    },
    authEmulator,
    firestoreEmulator,
    allowedOrigin,
    port: readInteger(env.MANEUVER_RECOVERY_PORT, 39_071, 1_024, 65_535, 'port'),
    maxJsonBodyBytes: readInteger(
      env.MANEUVER_RECOVERY_MAX_JSON_BYTES,
      64 * 1024 * 1024,
      1_024,
      128 * 1024 * 1024,
      'JSON body limit'
    ),
    snapshotDirectory: path.resolve(
      env.MANEUVER_RECOVERY_SNAPSHOT_DIR ??
        path.join(process.cwd(), '.maneuver', 'remote-sync-snapshots')
    ),
    restoreOwnerUid: readOptionalUid(env.MANEUVER_RECOVERY_RESTORE_OWNER_UID),
  };
}

function readOptionalUid(value) {
  if (value === undefined || value.trim() === '') return undefined;
  const normalized = value.trim();
  if (normalized.length > 128 || normalized.includes('/')) {
    throw new Error('MANEUVER_RECOVERY_RESTORE_OWNER_UID must be a valid Firebase Auth UID.');
  }
  return normalized;
}

function readEmulator(combined, host, port) {
  const value = combined ?? (host && port ? `${host}:${port}` : undefined);
  if (!value) return undefined;
  if (value.includes('://')) {
    throw new Error('Firebase emulator addresses must use host:port without a URL scheme.');
  }
  const match = value.match(/^([^:]+):(\d{1,5})$/);
  if (!match) {
    throw new Error(`Invalid Firebase emulator address: ${value}`);
  }
  const parsedPort = Number(match[2]);
  if (parsedPort < 1 || parsedPort > 65_535) {
    throw new Error(`Invalid Firebase emulator port: ${match[2]}`);
  }
  return { host: match[1], port: parsedPort };
}

function readInteger(value, fallback, minimum, maximum, label) {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`Recovery agent ${label} must be between ${minimum} and ${maximum}.`);
  }
  return parsed;
}

function printHelp() {
  console.log(`Maneuver Server-local Recovery agent

Required environment:
  MANEUVER_FIREBASE_PROJECT_ID       Firebase project operated by the team
  MANEUVER_RECOVERY_ALLOWED_ORIGIN  Exact Utilities app origin, for example http://localhost:5173

Authentication:
  Hosted Firebase uses Application Default Credentials to mint one custom token
  with maneuverServerLocal:true. Auth emulator mode instead creates a temporary
  emulator user and requires no Application Default Credentials. Credentials
  are exchanged only inside this Node process and never sent to the browser.

Optional environment:
  MANEUVER_FIREBASE_API_KEY
  MANEUVER_FIREBASE_AUTH_DOMAIN
  MANEUVER_FIREBASE_APP_ID
  MANEUVER_FIREBASE_AUTH_EMULATOR    host:port
  MANEUVER_FIRESTORE_EMULATOR        host:port
  MANEUVER_RECOVERY_PORT             default 39071
  MANEUVER_RECOVERY_MAX_JSON_BYTES   default 67108864
  MANEUVER_RECOVERY_SNAPSHOT_DIR     local snapshot directory
  MANEUVER_RECOVERY_RESTORE_OWNER_UID
                                        existing operator UID for a restore into
                                        an absent Firebase dataset
`);
}
