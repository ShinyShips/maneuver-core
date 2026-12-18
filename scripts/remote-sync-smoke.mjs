import { deleteApp, getApp, getApps, initializeApp } from 'firebase/app';
import { matchScoutingPayload } from './remote-sync-document-fixtures.mjs';
import {
  initializeApp as initializeAdminApp,
  deleteApp as deleteAdminApp,
} from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { createUserWithEmailAndPassword, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getDoc,
  getFirestore,
  setDoc,
  terminate,
} from 'firebase/firestore';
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
  let serverUserUid;
  const smokeStagePath = path.join(tmpdir(), 'maneuver-remote-sync-smoke-stage.txt');
  let smokeStage = 'Firebase smoke initialization';
  const updateSmokeStage = stage => {
    smokeStage = stage;
    writeFileSync(smokeStagePath, stage, 'utf8');
  };
  updateSmokeStage(smokeStage);
  try {
    const {
      createFirebaseDatasetOperatorClient,
      createFirebaseScoutRemoteSyncClient,
      createFirebaseServerLocalRecoveryClient,
    } = await vite.ssrLoadModule('/src/core/sync/firebase/firebaseRemoteSyncAdapter.ts');
    const { createFileServerLocalSnapshotStore } = await vite.ssrLoadModule(
      '/src/core/sync/firebase/fileServerLocalSnapshotStore.ts'
    );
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
    const operatorAdapter = createFirebaseDatasetOperatorClient(config);
    const operatorAuth = getAuth(
      getApp(`maneuver-remote-sync-operator-${config.firebase.projectId}`)
    );
    const operatorUser = (
      await createUserWithEmailAndPassword(
        operatorAuth,
        `operator-${Date.now()}@example.test`,
        'operator-correct-horse-battery-staple'
      )
    ).user;
    operatorUserUid = operatorUser.uid;
    const snapshotStorePath = path.join(tmpdir(), 'maneuver-remote-sync-smoke', projectId);
    const serverAdapter = createFirebaseServerLocalRecoveryClient(config, {
      snapshotStore: createFileServerLocalSnapshotStore(snapshotStorePath),
      restoreOwnerUid: operatorUser.uid,
    });
    adminApp = initializeAdminApp({ projectId }, `remote-sync-smoke-admin-${Date.now()}`);
    const adminAuth = getAdminAuth(adminApp);
    const serverUser = await adminAuth.createUser({
      email: `server-local-${Date.now()}@example.test`,
      password: 'server-local-correct-horse-battery-staple',
    });
    serverUserUid = serverUser.uid;
    await adminAuth.setCustomUserClaims(serverUser.uid, { maneuverServerLocal: true });
    const serverAuth = getAuth(
      getApp(`maneuver-remote-sync-server-local-${config.firebase.projectId}`)
    );
    await signInWithEmailAndPassword(
      serverAuth,
      serverUser.email,
      'server-local-correct-horse-battery-staple'
    );
    await serverAuth.currentUser.getIdToken(true);
    const dataset = await operatorAdapter.createDataset({
      displayName: 'Remote sync restore smoke dataset',
      operatorDeviceId: 'server-local-smoke',
    });
    const joinCredential = await operatorAdapter.createJoinCredential({
      datasetId: dataset.datasetId,
      operatorDeviceId: 'server-local-smoke',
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
    if ('createPortableDatasetSnapshotServerLocal' in browserAdapter) {
      throw new Error('The Firebase scout client exposed Server-local recovery authority.');
    }
    updateSmokeStage('durable snapshot creation and discovery');
    const portableSnapshot = await serverAdapter.createPortableDatasetSnapshotServerLocal({
      datasetId: dataset.datasetId,
      actorDeviceId: 'server-local-smoke',
      actorDisplayName: 'Server-local smoke',
      snapshotLabel: 'Known-good smoke state',
    });
    if ('ownerUid' in portableSnapshot.dataset) {
      throw new Error('Portable Firebase snapshots leaked provider-local owner metadata.');
    }
    if (portableSnapshot.cursor !== 260 || portableSnapshot.documents.length !== 260) {
      throw new Error('Portable Firebase snapshot is not a coherent current-state recovery point.');
    }
    const durableSnapshot = await serverAdapter.getPortableDatasetSnapshotServerLocal(
      dataset.datasetId,
      portableSnapshot.snapshotId
    );
    if (durableSnapshot.documents.length !== 260) {
      throw new Error('Portable Firebase snapshot was not durably retrievable.');
    }
    const restartedServerAdapter = createFirebaseServerLocalRecoveryClient(config, {
      snapshotStore: createFileServerLocalSnapshotStore(snapshotStorePath),
    });
    const snapshotAfterRestart = await restartedServerAdapter.getPortableDatasetSnapshotServerLocal(
      dataset.datasetId,
      portableSnapshot.snapshotId
    );
    if (snapshotAfterRestart.documents.length !== 260) {
      throw new Error('Portable Firebase snapshot did not survive adapter restart.');
    }
    const listedSnapshotsAfterRestart =
      await restartedServerAdapter.listPortableDatasetSnapshotsServerLocal(dataset.datasetId);
    const listedPortableSnapshot = listedSnapshotsAfterRestart.find(
      candidate => candidate.snapshotId === portableSnapshot.snapshotId
    );
    if (
      !listedPortableSnapshot ||
      listedPortableSnapshot.documentCount !== 260 ||
      listedPortableSnapshot.datasetId !== dataset.datasetId
    ) {
      throw new Error('Persisted portable snapshots were not discoverable after adapter restart.');
    }
    const snapshotRulesApp = initializeApp(config.firebase, `snapshot-rules-${Date.now()}`);
    const snapshotRulesFirestore = getFirestore(snapshotRulesApp);
    connectFirestoreEmulator(snapshotRulesFirestore, emulatorHost, emulatorPort);
    const forbiddenSnapshotRef = doc(
      snapshotRulesFirestore,
      'datasets',
      dataset.datasetId,
      'snapshots',
      portableSnapshot.snapshotId
    );
    await assertRejects(() => getDoc(forbiddenSnapshotRef), /permission-denied|PERMISSION_DENIED/);
    await assertRejects(
      () => setDoc(forbiddenSnapshotRef, { snapshotId: portableSnapshot.snapshotId }),
      /permission-denied|PERMISSION_DENIED/
    );
    await terminate(snapshotRulesFirestore);
    await deleteApp(snapshotRulesApp);
    if ('restorePortableDatasetSnapshotServerLocal' in browserAdapter) {
      throw new Error('The Firebase scout client exposed Server-local restore authority.');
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
    const restore = await serverAdapter.restorePortableDatasetSnapshotServerLocal({
      datasetId: dataset.datasetId,
      snapshot: portableSnapshot,
      actorDeviceId: 'server-local-smoke',
      actorDisplayName: 'Server-local smoke',
      warningAccepted: true,
      typedDatasetName: dataset.displayName,
      reason: 'Emulator recovery contract',
    });
    if (restore.status !== 'restored') {
      throw new Error(`Expected emulator restore to complete, received ${restore.status}.`);
    }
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
      throw new Error('Firebase server-local restore did not replay the snapshot state.');
    }
    if (restore.restoredDocuments.length !== 260) {
      throw new Error('Firebase server-local restore did not replace the full large dataset.');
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
    if (
      healthAfterRestore.currentCursor !== restore.cursor ||
      restore.cursor !== cursorBeforeRestore + 260
    ) {
      throw new Error('Firebase restore did not publish its final cursor after document chunks.');
    }
    const overviewAfterRestore = await browserAdapter.getJoinedDatasetOverview({
      datasetId: dataset.datasetId,
      deviceId: 'restore-smoke-client',
    });
    if (overviewAfterRestore.recentRestoreEvents[0]?.eventId !== restore.event.eventId) {
      throw new Error('Firebase restore did not publish its shared attributed Restore event.');
    }
    const lockInspectionFirestore = getFirestore(
      getApp(`maneuver-remote-sync-server-local-${config.firebase.projectId}`)
    );
    const completedRestoreLock = await getDoc(
      doc(lockInspectionFirestore, 'datasets', dataset.datasetId, 'metadata', 'mutation_lock')
    );
    if (completedRestoreLock.exists()) {
      throw new Error('Firebase restore left its operation lock behind after final publication.');
    }
    updateSmokeStage('failed restore lock simulation and repair');
    const partialDocument = restore.restoredDocuments.find(
      document => document.documentId === 'restore-smoke-entry-0'
    );
    if (!partialDocument) {
      throw new Error('Firebase restore lock regression could not find its partial document.');
    }
    const partialCursor = restore.cursor + 1;
    const partiallyPublishedDocument = {
      ...partialDocument,
      revision: partialDocument.revision + 1,
      updatedAt: Date.now(),
      updatedByDeviceId: 'failed-restore-smoke',
      payload: { ...partialDocument.payload, comments: 'partially published failed restore' },
      lastChangeCursor: partialCursor,
    };
    await setDoc(
      doc(
        lockInspectionFirestore,
        'datasets',
        dataset.datasetId,
        'documents',
        `${partiallyPublishedDocument.documentType}_${partiallyPublishedDocument.documentId}`
      ),
      partiallyPublishedDocument
    );
    await setDoc(
      doc(
        lockInspectionFirestore,
        'datasets',
        dataset.datasetId,
        'document_changes',
        partialCursor.toString()
      ),
      {
        datasetId: dataset.datasetId,
        cursor: partialCursor,
        documentId: partiallyPublishedDocument.documentId,
        documentType: partiallyPublishedDocument.documentType,
        revision: partiallyPublishedDocument.revision,
        changedAt: partiallyPublishedDocument.updatedAt,
        operation: 'upsert',
        document: partiallyPublishedDocument,
      }
    );
    const failedRestoreLockRef = doc(
      lockInspectionFirestore,
      'datasets',
      dataset.datasetId,
      'metadata',
      'mutation_lock'
    );
    await setDoc(failedRestoreLockRef, {
      kind: 'restore',
      operationId: 'simulated-partial-restore',
      acquiredAt: Date.now(),
      status: 'failed',
      failedAt: Date.now(),
    });
    const unconfirmedRepair = await serverAdapter.restorePortableDatasetSnapshotServerLocal({
      datasetId: dataset.datasetId,
      snapshot: portableSnapshot,
      actorDeviceId: 'server-local-smoke',
      actorDisplayName: 'Server-local smoke',
      warningAccepted: false,
      typedDatasetName: dataset.displayName,
    });
    if (
      unconfirmedRepair.status !== 'confirmation-required' ||
      (await getDoc(failedRestoreLockRef)).data()?.status !== 'failed'
    ) {
      throw new Error('An incomplete recovery Restore cleared the failed operation lock.');
    }
    updateSmokeStage('failed restore snapshot guard');
    await assertRejects(
      () =>
        serverAdapter.createPortableDatasetSnapshotServerLocal({
          datasetId: dataset.datasetId,
          actorDeviceId: 'server-local-smoke',
          actorDisplayName: 'Server-local smoke',
          snapshotLabel: 'Must not clear failed restore lock',
        }),
      /failed recovery action requiring restore/
    );
    if ((await getDoc(failedRestoreLockRef)).data()?.status !== 'failed') {
      throw new Error('Routine snapshot creation cleared a failed Restore lock.');
    }
    updateSmokeStage('failed restore joined-client guard');
    await assertRejects(
      () =>
        browserAdapter.pushDocuments({
          datasetId: dataset.datasetId,
          deviceId: 'restore-smoke-client',
          documents: [],
        }),
      /recovery action/
    );
    updateSmokeStage('failed restore repair');
    const repairRestore = await serverAdapter.restorePortableDatasetSnapshotServerLocal({
      datasetId: dataset.datasetId,
      snapshot: portableSnapshot,
      actorDeviceId: 'server-local-smoke',
      actorDisplayName: 'Server-local smoke',
      warningAccepted: true,
      typedDatasetName: dataset.displayName,
      reason: 'Recover simulated partial Restore publication',
    });
    if (repairRestore.status !== 'restored' || (await getDoc(failedRestoreLockRef)).exists()) {
      throw new Error('A successful recovery Restore did not clear the failed operation lock.');
    }
    await browserAdapter.pushDocuments({
      datasetId: dataset.datasetId,
      deviceId: 'restore-smoke-client',
      documents: [],
    });
    updateSmokeStage('Cleanup authority and revocation');
    const cleanupCredential = await operatorAdapter.createCleanupCredential({
      datasetId: dataset.datasetId,
      operatorDeviceId: 'server-local-smoke',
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
    const serverRecoveryBatches = await serverAdapter.listRejoinRecoveryBatchesServerLocal({
      datasetId: dataset.datasetId,
      actorDeviceId: 'server-local-smoke',
      actorDisplayName: 'Server-local smoke',
    });
    if (serverRecoveryBatches[0]?.batchId !== recoveryBatch.batchId) {
      throw new Error('Firebase server-local recovery authority could not list review batches.');
    }
    const reconsideredRecovery = await serverAdapter.reconsiderRejectedRejoinEntriesServerLocal({
      datasetId: dataset.datasetId,
      actorDeviceId: 'server-local-smoke',
      actorDisplayName: 'Server-local smoke',
      batchId: recoveryBatch.batchId,
      entryIds: [recoveryBatch.entries[1].entryId],
    });
    if (reconsideredRecovery.entries[1]?.status !== 'pending') {
      throw new Error('Firebase server-local recovery could not reconsider a held entry.');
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
      operatorDeviceId: 'server-local-smoke',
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
    updateSmokeStage('global rejoin reset');
    const globalReset = await serverAdapter.resetDatasetForRejoinServerLocal({
      datasetId: dataset.datasetId,
      actorDeviceId: 'server-local-smoke',
      actorDisplayName: 'Server-local smoke',
      typedDatasetName: dataset.displayName,
    });
    if (
      globalReset.operation !== 'global-rejoin-reset' ||
      globalReset.event.actorDisplayName !== 'Server-local smoke' ||
      globalReset.event.replacementJoinCredentialId !==
        globalReset.replacementJoinCredential.credentialId
    ) {
      throw new Error('Firebase global rejoin reset did not return the distinct reset result.');
    }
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
      credentialId: globalReset.replacementJoinCredential.credentialId,
      credentialSecret: globalReset.replacementJoinCredential.secret,
      deviceId: 'rejoined-after-reset-smoke-client',
      deviceDisplayName: 'Rejoined after reset smoke client',
    });

    updateSmokeStage('absent dataset migration');
    const migrationDatasetId = `migration-${crypto.randomUUID()}`;
    const migrationSnapshot = {
      ...portableSnapshot,
      snapshotId: crypto.randomUUID(),
      snapshotLabel: `${portableSnapshot.snapshotLabel} (migration copy)`,
      dataset: { ...portableSnapshot.dataset, datasetId: migrationDatasetId },
      cursor: 3,
      documents: portableSnapshot.documents.slice(0, 3).map(document => ({
        ...document,
        datasetId: migrationDatasetId,
      })),
    };
    const migrationRestore = await serverAdapter.restorePortableDatasetSnapshotServerLocal({
      datasetId: migrationDatasetId,
      snapshot: migrationSnapshot,
      actorDeviceId: 'migration-server-local-smoke',
      actorDisplayName: 'Migration server-local smoke',
      warningAccepted: true,
      typedDatasetName: migrationSnapshot.dataset.displayName,
      reason: 'Absent-target migration contract',
    });
    if (migrationRestore.status !== 'restored') {
      throw new Error(
        `Expected Firebase migration to complete, received ${migrationRestore.status}.`
      );
    }
    const migrationBrowserAdapter = createScoutAdapter('migration-smoke-client');
    const migratedDatasetRecord = (
      await getAdminFirestore(adminApp).doc(`datasets/${migrationDatasetId}`).get()
    ).data();
    const migratedOwnerRecord = await getAdminFirestore(adminApp)
      .doc(`datasets/${migrationDatasetId}/operators/${operatorUser.uid}`)
      .get();
    if (migratedDatasetRecord?.ownerUid !== operatorUser.uid || !migratedOwnerRecord.exists) {
      throw new Error(
        'Fresh Firebase migration did not atomically establish its provider-local owner.'
      );
    }
    const migrationCredential = await operatorAdapter.createJoinCredential({
      datasetId: migrationDatasetId,
      operatorDeviceId: 'migration-server-local-smoke',
    });
    await migrationBrowserAdapter.joinDataset({
      datasetId: migrationDatasetId,
      credentialId: migrationCredential.credentialId,
      credentialSecret: migrationCredential.secret,
      deviceId: 'migration-smoke-client',
      deviceDisplayName: 'Migration smoke client',
    });
    const migrationReplay = await migrationBrowserAdapter.pullChanges({
      datasetId: migrationDatasetId,
      deviceId: 'migration-smoke-client',
      afterCursor: 0,
      pageSize: 300,
    });
    if (migrationReplay.changes.length !== migrationSnapshot.documents.length) {
      throw new Error('Fresh Firebase deployment did not replay the migrated snapshot.');
    }
    console.log('Remote sync Firebase server-local restore contract passed.');
  } catch (error) {
    throw new Error(`Remote sync Firebase smoke failed during ${smokeStage}.`, { cause: error });
  } finally {
    if (adminApp) {
      const auth = getAdminAuth(adminApp);
      if (serverUserUid) await auth.deleteUser(serverUserUid).catch(() => undefined);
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
