import { deleteApp, getApps } from 'firebase/app';
import { matchScoutingPayload } from './remote-sync-document-fixtures.mjs';
import {
  initializeApp as initializeAdminApp,
  deleteApp as deleteAdminApp,
} from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore, terminate } from 'firebase/firestore';
import { createServer } from 'vite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeFileSync } from 'node:fs';

const useEmulator = process.argv.includes('--emulator');
const projectId =
  process.env.VITE_FIREBASE_PROJECT_ID ||
  process.env.FIREBASE_PROJECT_ID ||
  (useEmulator ? 'maneuver-dev' : undefined);
const emulatorHost =
  process.env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST ||
  process.env.FIRESTORE_EMULATOR_HOST?.split(':')[0] ||
  (useEmulator ? '127.0.0.1' : undefined);
const emulatorPort = Number(
  process.env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT ||
    process.env.FIRESTORE_EMULATOR_HOST?.split(':')[1] ||
    8080
);
const authEmulatorHost =
  process.env.VITE_FIREBASE_AUTH_EMULATOR_HOST || (useEmulator ? '127.0.0.1' : undefined);
const authEmulatorPort = Number(process.env.VITE_FIREBASE_AUTH_EMULATOR_PORT || 9099);

if (!projectId) {
  throw new Error(
    'Set VITE_FIREBASE_PROJECT_ID or FIREBASE_PROJECT_ID before running the Remote sync smoke check.'
  );
}

if (!useEmulator) {
  await runHostedAuthenticatedSmoke();
}

if (useEmulator) {
  if (!authEmulatorHost || !emulatorHost) {
    throw new Error('The authenticated emulator smoke requires Auth and Firestore emulators.');
  }
  process.env.FIREBASE_AUTH_EMULATOR_HOST = `${authEmulatorHost}:${authEmulatorPort}`;
  process.env.FIRESTORE_EMULATOR_HOST = `${emulatorHost}:${emulatorPort}`;
  const vite = await createServer({
    appType: 'custom',
    configFile: false,
    logLevel: 'error',
    root: process.cwd(),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true },
  });
  let adminApp;
  let operatorUserUid;
  const smokeStagePath = path.join(tmpdir(), 'maneuver-remote-sync-smoke-stage.txt');
  let smokeStage = 'Firebase smoke initialization';
  const updateSmokeStage = stage => {
    smokeStage = stage;
    writeFileSync(smokeStagePath, stage, 'utf8');
  };
  updateSmokeStage(smokeStage);
  try {
    const { createFirebaseScoutRemoteSyncClient } = await vite.ssrLoadModule(
      '/src/core/sync/firebase/firebaseRemoteSyncAdapter.ts'
    );
    const { createFirebaseUtilitiesBackend } = await vite.ssrLoadModule(
      '/src/core/sync/firebase/firebaseUtilitiesBackend.ts'
    );
    const { makeBackup, parseBackup, serializeBackup } = await vite.ssrLoadModule(
      '/src/core/sync/browserBackup.ts'
    );
    const { prepareRestore } = await vite.ssrLoadModule('/src/core/sync/browserRestore.ts');
    const config = {
      firebase: {
        projectId,
        apiKey: 'local-dev-api-key',
        appId: `maneuver-${projectId}-restore-contract`,
      },
      firestoreEmulator: { host: emulatorHost, port: emulatorPort },
      authEmulator: { host: authEmulatorHost, port: authEmulatorPort },
    };
    const createScoutAdapter = deviceId =>
      createFirebaseScoutRemoteSyncClient({
        ...config,
        appName: `maneuver-remote-sync-scout-${config.firebase.projectId}-${deviceId}`,
      });
    const browserAdapter = createScoutAdapter('restore-smoke-client');
    const owner = createFirebaseUtilitiesBackend(config);
    const operatorAdapter = owner.operator;
    operatorUserUid = (
      await owner.createEmulatorOperator(
        `operator-${Date.now()}@example.test`,
        'operator-correct-horse-battery-staple'
      )
    ).uid;
    adminApp = initializeAdminApp({ projectId }, `remote-sync-smoke-admin-${Date.now()}`);
    const dataset = await operatorAdapter.createDataset({
      displayName: 'Remote sync restore smoke dataset',
      operatorDeviceId: 'operator-smoke',
    });
    const joinCredential = await operatorAdapter.createJoinCredential({
      datasetId: dataset.datasetId,
      operatorDeviceId: 'operator-smoke',
    });
    const admission = {
      datasetId: dataset.datasetId,
      credentialId: joinCredential.credentialId,
      credentialSecret: joinCredential.secret,
    };
    await browserAdapter.joinDataset({
      ...admission,
      deviceId: 'restore-smoke-client',
      deviceDisplayName: 'Restore smoke client',
    });
    updateSmokeStage('large dataset seed');
    const seedDocuments = Array.from({ length: 260 }, (_, index) => ({
      documentId: `restore-smoke-entry-${index}`,
      documentType: 'match-scouting-entry',
      scopeKey: '2026miket',
      tombstone: false,
      payload: matchScoutingPayload(`restore-smoke-entry-${index}`, { comments: `snapshot state ${index}` }),
    }));
    for (let start = 0; start < seedDocuments.length; start += 100) {
      await browserAdapter.pushDocuments({
        datasetId: dataset.datasetId,
        deviceId: 'restore-smoke-client',
        documents: seedDocuments.slice(start, start + 100),
      });
    }
    updateSmokeStage('browser backup');
    const captured = await owner.versions.capture(dataset.datasetId);
    if ('ownerUid' in captured.dataset) {
      throw new Error('A browser backup leaked provider-local owner metadata.');
    }
    const backup = parseBackup(serializeBackup(makeBackup(captured)));
    if (backup.snapshot.cursor !== 260 || backup.snapshot.documents.length !== 260) {
      throw new Error('The browser backup is not a coherent copy of the current state.');
    }
    await browserAdapter.pushDocuments({
      datasetId: dataset.datasetId,
      deviceId: 'restore-smoke-client',
      documents: [
        {
          documentId: 'restore-smoke-entry-0',
          documentType: 'match-scouting-entry',
          scopeKey: '2026miket',
          tombstone: false,
          payload: matchScoutingPayload('restore-smoke-entry-0', { comments: 'diverged state', timestamp: 200 }),
        },
      ],
    });
    const cursorBeforeRestore = (await browserAdapter.getDatasetHealth(dataset.datasetId))
      .currentCursor;
    updateSmokeStage('large dataset restore');
    const restore = await prepareRestore(
      owner.versions,
      captured.dataset,
      backup,
      dataset.displayName
    );
    await restore.commit('saved');
    const replay = await browserAdapter.pullChanges({
      datasetId: dataset.datasetId,
      deviceId: 'restore-smoke-client',
      afterCursor: cursorBeforeRestore,
      pageSize: 300,
    });
    const restoredDocument = replay.changes.find(
      change => change.documentId === 'restore-smoke-entry-0'
    )?.document;
    if (restoredDocument?.payload?.comments !== 'snapshot state 0') {
      throw new Error('Firebase restore did not replay the backed-up state.');
    }
    if (
      replay.changes.length !== 260 ||
      replay.changes.some((change, index) => change.cursor !== cursorBeforeRestore + index + 1)
    ) {
      throw new Error(
        'Firebase chunked restore did not publish one contiguous Canonical change sequence.'
      );
    }
    const healthAfterRestore = await browserAdapter.getDatasetHealth(dataset.datasetId);
    if (healthAfterRestore.currentCursor !== cursorBeforeRestore + 260) {
      throw new Error('Firebase restore did not publish its final cursor after document chunks.');
    }
    const overviewAfterRestore = await browserAdapter.getJoinedDatasetOverview({
      datasetId: dataset.datasetId,
      deviceId: 'restore-smoke-client',
    });
    if (overviewAfterRestore.recentRestoreEvents[0]?.snapshotLabel !== backup.snapshot.snapshotLabel) {
      throw new Error('Firebase restore did not publish its shared attributed Restore event.');
    }
    updateSmokeStage('Cleanup authority and revocation');
    const cleanupCredential = await operatorAdapter.createCleanupCredential({
      datasetId: dataset.datasetId,
      operatorDeviceId: 'operator-smoke',
    });
    const cleanupAdapter = createScoutAdapter('cleanup-revocation-smoke-client');
    await cleanupAdapter.joinDataset({
      ...admission,
      deviceId: 'cleanup-revocation-smoke-client',
      deviceDisplayName: 'Cleanup revocation smoke client',
    });
    await cleanupAdapter.provisionCleanupAuthority({
      datasetId: dataset.datasetId,
      deviceId: 'cleanup-revocation-smoke-client',
      credentialId: cleanupCredential.credentialId,
      credentialSecret: cleanupCredential.secret,
    });
    const revocationTargetAdapter = createScoutAdapter('revocation-smoke-target');
    await revocationTargetAdapter.joinDataset({
      ...admission,
      deviceId: 'revocation-smoke-target',
      deviceDisplayName: 'Revocation smoke target',
    });
    await cleanupAdapter.revokeJoinedDevice({
      datasetId: dataset.datasetId,
      actorDeviceId: 'cleanup-revocation-smoke-client',
      targetDeviceId: 'revocation-smoke-target',
    });
    const restartedBrowserAdapter = createScoutAdapter('revocation-smoke-target');
    await assertRejects(
      () =>
        restartedBrowserAdapter.pushDocuments({
          datasetId: dataset.datasetId,
          deviceId: 'revocation-smoke-target',
          documents: [],
        }),
      /revoked/
    );
    await assertRejects(
      () =>
        restartedBrowserAdapter.pullChanges({
          datasetId: dataset.datasetId,
          deviceId: 'revocation-smoke-target',
          afterCursor: 0,
        }),
      /revoked/
    );
    // Rejoin recovery is deliberately tied to the same authenticated identity that owned the
    // revoked device. Rebind that identity to a fresh device instead of impersonating it from
    // an unrelated anonymous Firebase session.
    const rejoinRecoveryAdapter = revocationTargetAdapter;
    await rejoinRecoveryAdapter.joinDataset({
      ...admission,
      deviceId: 'rejoin-recovery-smoke-client',
      deviceDisplayName: 'Rejoin recovery smoke client',
    });
    updateSmokeStage('rejoin recovery review');
    const recoveryBatch = await rejoinRecoveryAdapter.submitRejoinRecoveryBatch({
      datasetId: dataset.datasetId,
      deviceId: 'rejoin-recovery-smoke-client',
      revokedDeviceId: 'revocation-smoke-target',
      documents: [
        {
          documentId: 'rejoin-recovery-smoke-entry-a',
          documentType: 'match-scouting-entry',
          scopeKey: '2026miket',
          tombstone: false,
          payload: matchScoutingPayload('rejoin-recovery-smoke-entry-a', { comments: 'recover a' }),
        },
        {
          documentId: 'rejoin-recovery-smoke-entry-b',
          documentType: 'match-scouting-entry',
          scopeKey: '2026miket',
          tombstone: false,
          payload: matchScoutingPayload('rejoin-recovery-smoke-entry-b', { comments: 'recover b' }),
        },
      ],
    });
    await assertRejects(
      () =>
        rejoinRecoveryAdapter.listRejoinRecoveryBatches({
          datasetId: dataset.datasetId,
          deviceId: 'rejoin-recovery-smoke-client',
        }),
      /cleanup authority/
    );
    const browserRecoveryBatches = await cleanupAdapter.listRejoinRecoveryBatches({
      datasetId: dataset.datasetId,
      deviceId: 'cleanup-revocation-smoke-client',
    });
    if (browserRecoveryBatches[0]?.batchId !== recoveryBatch.batchId) {
      throw new Error('Firebase cleanup review could not list a submitted rejoin recovery batch.');
    }
    const recoveryPreview = await cleanupAdapter.previewRejoinRecoveryBatch({
      datasetId: dataset.datasetId,
      deviceId: 'cleanup-revocation-smoke-client',
      batchId: recoveryBatch.batchId,
    });
    if (recoveryPreview.entries.some(entry => entry.previewStatus !== 'smart-merge')) {
      throw new Error('Firebase rejoin recovery preview did not expose smart-merge candidates.');
    }
    const partialRecovery = await cleanupAdapter.reviewRejoinRecoveryBatch({
      datasetId: dataset.datasetId,
      deviceId: 'cleanup-revocation-smoke-client',
      batchId: recoveryBatch.batchId,
      decisions: [
        {
          entryId: recoveryBatch.entries[0].entryId,
          action: 'approve',
          resolution: 'smart-merge',
        },
        { entryId: recoveryBatch.entries[1].entryId, action: 'reject' },
      ],
    });
    if (partialRecovery.status !== 'completed') {
      throw new Error('Firebase rejoin recovery did not persist per-entry review decisions.');
    }
    const ownerReview = { datasetId: dataset.datasetId, deviceId: owner.ownerAccess.actorId };
    const ownerRecoveryBatches =
      await owner.ownerAccess.client.listRejoinRecoveryBatches(ownerReview);
    if (ownerRecoveryBatches[0]?.batchId !== recoveryBatch.batchId) {
      throw new Error('The team owner could not list rejoin recovery batches.');
    }
    const reconsideredRecovery = await owner.ownerAccess.client.reconsiderRejectedRejoinEntries({
      ...ownerReview,
      batchId: recoveryBatch.batchId,
      entryIds: [recoveryBatch.entries[1].entryId],
    });
    if (reconsideredRecovery.entries[1]?.status !== 'pending') {
      throw new Error('The team owner could not reconsider a held recovery entry.');
    }
    const expiringCleanupAdapter = createScoutAdapter('expiring-cleanup-smoke-client');
    await expiringCleanupAdapter.joinDataset({
      ...admission,
      deviceId: 'expiring-cleanup-smoke-client',
      deviceDisplayName: 'Expiring cleanup smoke client',
    });
    const expiryRevocationTargetAdapter = createScoutAdapter('expiry-revocation-smoke-target');
    await expiryRevocationTargetAdapter.joinDataset({
      ...admission,
      deviceId: 'expiry-revocation-smoke-target',
      deviceDisplayName: 'Expiry revocation smoke target',
    });
    const cleanupExpiresAt = Date.now() + 1_500;
    const expiringCleanupCredential = await operatorAdapter.createCleanupCredential({
      datasetId: dataset.datasetId,
      operatorDeviceId: 'operator-smoke',
      expiresAt: cleanupExpiresAt,
    });
    await expiringCleanupAdapter.provisionCleanupAuthority({
      datasetId: dataset.datasetId,
      deviceId: 'expiring-cleanup-smoke-client',
      credentialId: expiringCleanupCredential.credentialId,
      credentialSecret: expiringCleanupCredential.secret,
      credentialExpiresAt: expiringCleanupCredential.expiresAt,
    });
    await new Promise(resolve =>
      setTimeout(resolve, Math.max(0, cleanupExpiresAt - Date.now()) + 100)
    );
    await assertRejects(
      () =>
        expiringCleanupAdapter.revokeJoinedDevice({
          datasetId: dataset.datasetId,
          actorDeviceId: 'expiring-cleanup-smoke-client',
          targetDeviceId: 'expiry-revocation-smoke-target',
        }),
      /does not have cleanup authority/
    );
    updateSmokeStage('disconnect everyone');
    const { credential: replacementCredential } = await owner.ownerAccess.disconnectEveryone(
      dataset.datasetId,
      dataset.displayName
    );
    await assertRejects(
      () =>
        cleanupAdapter.pullChanges({
          datasetId: dataset.datasetId,
          deviceId: 'cleanup-revocation-smoke-client',
          afterCursor: 0,
        }),
      /revoked/
    );
    await assertRejects(
      () =>
        createScoutAdapter('old-artifact-smoke-client').joinDataset({
          ...admission,
          deviceId: 'old-artifact-smoke-client',
          deviceDisplayName: 'Old artifact smoke client',
        }),
      /credential was rejected.*invalid, expired, or revoked/
    );
    updateSmokeStage('replacement join artifact admission');
    await createScoutAdapter('rejoined-after-reset-smoke-client').joinDataset({
      datasetId: dataset.datasetId,
      credentialId: replacementCredential.credentialId,
      credentialSecret: replacementCredential.secret,
      deviceId: 'rejoined-after-reset-smoke-client',
      deviceDisplayName: 'Rejoined after reset smoke client',
    });
    console.log('Remote sync Firebase emulator smoke passed.');
  } catch (error) {
    throw new Error(`Remote sync Firebase smoke failed during ${smokeStage}.`, { cause: error });
  } finally {
    if (adminApp) {
      const auth = getAdminAuth(adminApp);
      if (operatorUserUid) await auth.deleteUser(operatorUserUid).catch(() => undefined);
      await deleteAdminApp(adminApp);
    }
    for (const clientApp of getApps()) {
      await terminate(getFirestore(clientApp)).catch(() => undefined);
      await deleteApp(clientApp).catch(() => undefined);
    }
    await vite.close();
  }
}

async function runHostedAuthenticatedSmoke() {
  const email = process.env.MANEUVER_FIREBASE_SMOKE_OPERATOR_EMAIL;
  const password = process.env.MANEUVER_FIREBASE_SMOKE_OPERATOR_PASSWORD;
  if (!email || !password) {
    throw new Error(
      'Hosted Remote sync smoke requires MANEUVER_FIREBASE_SMOKE_OPERATOR_EMAIL and MANEUVER_FIREBASE_SMOKE_OPERATOR_PASSWORD.'
    );
  }
  const vite = await createServer({
    appType: 'custom',
    configFile: false,
    logLevel: 'error',
    root: process.cwd(),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true },
  });
  try {
    const { createFirebaseUtilitiesBackend } = await vite.ssrLoadModule(
      '/src/core/sync/firebase/firebaseUtilitiesBackend.ts'
    );
    const backend = createFirebaseUtilitiesBackend({
      firebase: {
        projectId,
        apiKey: process.env.VITE_FIREBASE_API_KEY,
        authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
        appId: process.env.VITE_FIREBASE_APP_ID,
      },
    });
    await backend.signInWithEmailPassword(email, password);
    const ownedDatasets = await backend.listOwnedDatasets();
    const requestedDatasetId = process.env.MANEUVER_FIREBASE_SMOKE_DATASET_ID;
    if (requestedDatasetId) {
      await backend.operator.getDatasetHealth(requestedDatasetId);
    }
    await backend.signOut();
    console.log(
      `Remote sync authenticated hosted smoke passed for ${projectId} (${ownedDatasets.length} owned dataset(s)).`
    );
  } finally {
    await vite.close();
  }
}

async function assertRejects(operation, expected) {
  try {
    await operation();
  } catch (error) {
    const errorText =
      error instanceof Error
        ? `${error.message} ${'code' in error ? String(error.code) : ''}`
        : String(error);
    if (expected.test(errorText)) {
      return;
    }
    throw error;
  }
  throw new Error(`Expected operation to reject with ${expected}.`);
}
