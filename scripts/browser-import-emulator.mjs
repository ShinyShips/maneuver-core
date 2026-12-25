import { matchScoutingPayload } from './remote-sync-document-fixtures.mjs';
import assert from 'node:assert/strict';
import { deleteApp, getApps, getApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import {
  setLogLevel,
  setDoc,
  writeBatch,
  Timestamp,
  getDocFromServer,
  getFirestore,
  doc,
  updateDoc,
  deleteField,
  collection,
  getDocs,
  query,
  where,
} from 'firebase/firestore';
import { createServer } from 'vite';

export async function verifyImport(json) {
  setLogLevel('silent');
  const projectId = 'demo-backup-destination';
  assert.equal(process.env.GCLOUD_PROJECT, projectId);
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:18082');
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:19097');
  const config = {
    firebase: { projectId, appId: 'import-test', apiKey: 'local-dev-api-key' },
    authEmulator: { host: '127.0.0.1', port: 19097 },
    firestoreEmulator: { host: '127.0.0.1', port: 18082 },
  };
  const vite = await createServer({
    configFile: false,
    appType: 'custom',
    logLevel: 'error',
    resolve: { alias: { '@': process.cwd().replaceAll('\\', '/') + '/src' } },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  try {
    const load = path => vite.ssrLoadModule('/src/' + path + '.ts');
    const { parseBackup } = await load('core/sync/browserBackup');
    const { createFirebaseUtilitiesBackend } = await load(
      'core/sync/firebase/firebaseUtilitiesBackend'
    );
    const { createFirebaseScoutRemoteSyncClient } = await load(
      'core/sync/firebase/firebaseRemoteSyncAdapter'
    );
    const { serializeFirebaseJoinArtifact } = await load(
      'core/sync/firebase/firebaseArtifactCodec'
    );
    const { createBrowserUtilitiesOperatorService } = await load(
      'utilities/browserUtilitiesOperatorService'
    );
    const owner = createFirebaseUtilitiesBackend({ ...config, appName: 'destination' });
    await owner.createEmulatorOperator('destination@example.test', 'test-password');
    const operatorDeviceId = 'new-console';
    const existing = await owner.operator.createDataset({
      displayName: 'Unrelated space',
      operatorDeviceId,
    });
    const unrelated = await owner.versions.read(existing.datasetId);
    const service = createBrowserUtilitiesOperatorService(
      {
        ...owner,
        serializeJoinArtifact: input => serializeFirebaseJoinArtifact({ ...input, config }),
      },
      operatorDeviceId
    );
    const backup = parseBackup(json);
    const input = { operatorDeviceId, displayName: backup.snapshot.dataset.displayName, backup };
    const app = getApp('destination');
    const auth = getAuth(app),
      db = getFirestore(app);
    const owned = query(collection(db, 'datasets'), where('ownerUid', '==', auth.currentUser.uid));
    await assert.rejects(
      owner.versions.createFromBackup({ ...backup, counts: {} }, operatorDeviceId),
      /counts/i
    );
    assert.equal((await getDocs(owned)).size, 1);
    const { FirebaseAuthenticatedAccess } = await load(
      'core/sync/firebase/firebaseAuthenticatedAccess'
    );
    const pending = await new FirebaseAuthenticatedAccess(auth, db).createDataset(
      { displayName: 'Interrupted import', operatorDeviceId },
      '0'.repeat(64)
    );
    await assert.rejects(
      owner.operator.createJoinCredential({
        datasetId: pending.datasetId,
        operatorDeviceId,
        ownerInvite: {},
      }),
      /permission.denied|insufficient permissions/i
    );
    await assert.rejects(
      updateDoc(doc(db, 'datasets', pending.datasetId), { importPending: deleteField() }),
      /permission.denied|insufficient permissions/i
    );
    await assert.rejects(owner.getOwnedDataset(pending.datasetId), /still importing/);
    assert.equal(await owner.getOwnerInvite(pending.datasetId), null);
    assert.equal((await owner.listOwnedDatasets()).length, 1);
    await owner.versions.discardImport(pending.datasetId);
    assert.equal((await getDocs(owned)).size, 1);
    const crashed = new owner.versions.constructor(db);
    crashed.reviews.stage = async () => {
      throw new Error('Interrupted import');
    };
    await assert.rejects(crashed.createFromBackup(backup, operatorDeviceId), /Interrupted import/);
    const [interrupted] = await owner.versions.pendingImports();
    assert.ok(interrupted);
    const wrong = structuredClone(backup);
    wrong.snapshot.dataset.displayName = 'Wrong file';
    await assert.rejects(
      owner.versions.createFromBackup(wrong, operatorDeviceId, interrupted.datasetId),
      /original backup/
    );
    const result = await service.createDataset({ ...input, resumeImportId: interrupted.datasetId });
    assert.equal(result.dataset.datasetId, interrupted.datasetId);
    assert.equal((await owner.versions.pendingImports()).length, 0);
    await assert.rejects(owner.versions.discardImport(interrupted.datasetId), /no longer pending/);
    const id = result.dataset.datasetId;
    assert.notEqual(id, backup.snapshot.dataset.datasetId);
    assert.notEqual(id, existing.datasetId);
    const target = await owner.getOwnedDataset(id);
    assert.equal(target.teamNumber, 6328);
    assert.equal(target.season, 2026);
    assert.equal(target.createdByDeviceId, operatorDeviceId);
    assert.equal(target.displayName, backup.snapshot.dataset.displayName);
    assert.equal((await owner.listJoinedDevices(id)).length, 0);
    assert.equal((await owner.ownerAccess.list(id)).size, 0);
    const invitation = JSON.parse(result.joinArtifact.json);
    const { credential } = await owner.getOwnerInvite(id);
    assert.equal(credential.secret, invitation.credentialSecret);
    const scout = createFirebaseScoutRemoteSyncClient({ ...config, appName: 'destination-scout' });
    const deviceId = 'new-scout';
    await scout.joinDataset({
      datasetId: id,
      credentialId: credential.credentialId,
      credentialSecret: credential.secret,
      deviceId,
      deviceDisplayName: 'New scout',
    });
    const { changes } = await scout.pullChanges({ datasetId: id, deviceId, afterCursor: 0 });
    assert.deepEqual(
      changes.map(change => change.document.payload),
      backup.snapshot.documents.map(row => row.payload)
    );
    assert.ok(changes.every(change => change.document.datasetId === id && change.datasetId === id));
    const beforeReset = await owner.versions.read(id);
    await owner.ownerAccess.set(id, deviceId, true);
    await service.openDataset({ datasetId: id });
    const reset = confirmation => service.disconnectEveryone({ datasetId: id, confirmation });
    await assert.rejects(reset('wrong name'), /exact team space name/);
    assert.equal((await owner.getOwnerInvite(id)).credential.credentialId, credential.credentialId);
    const extra = await owner.operator.createJoinCredential({ datasetId: id, operatorDeviceId });
    const oldCleanup = await owner.operator.createCleanupCredential({
      datasetId: id,
      operatorDeviceId,
    });
    const denied = promise => assert.rejects(promise, { code: 'permission-denied' });
    const marker = doc(db, 'datasets', id, 'metadata', 'access');
    const managerDb = getFirestore(getApp('destination-scout'));
    await denied(setDoc(doc(managerDb, marker.path), { epoch: 1 }));
    await denied(setDoc(marker, { epoch: 1 }));
    assert.equal((await owner.getOwnerInvite(id)).credential.credentialId, credential.credentialId);
    // Start joining before everyone is disconnected and finish afterward. It must fail.
    createFirebaseScoutRemoteSyncClient({ ...config, appName: 'racing-join' });
    const racing = getApp('racing-join');
    const {
      user: { uid },
    } = await signInAnonymously(getAuth(racing));
    const raceDb = getFirestore(racing);
    const joinedAt = Date.now();
    const late = { datasetId: id, deviceId: 'late-join', uid };
    await setDoc(doc(raceDb, 'datasets', id, 'join_proofs', uid), {
      ...late,
      credentialId: credential.credentialId,
      credentialSecret: credential.secret,
      createdAt: joinedAt,
      expiresAt: Timestamp.fromMillis(joinedAt + 300000),
    });
    const batch = writeBatch(raceDb);
    batch.set(doc(raceDb, 'datasets', id, 'memberships', uid), { ...late, joinedAt });
    batch.set(doc(raceDb, 'datasets', id, 'devices', late.deviceId), {
      datasetId: id,
      deviceId: late.deviceId,
      displayName: 'Late',
      joinedAt,
      authUid: uid,
    });
    const fresh = await reset(target.displayName);
    await denied(batch.commit());
    await denied(getDocFromServer(doc(managerDb, 'datasets', id, 'metadata', 'cursor')));
    await denied(
      updateDoc(doc(managerDb, 'datasets', id, 'public_cleanup_devices', deviceId), {
        revokedAt: Date.now(),
      })
    );
    await assert.rejects(owner.ownerAccess.set(id, deviceId, true), /no longer connected/);
    const saved = await owner.getOwnerInvite(id);
    assert.equal(saved.credential.credentialId, fresh.credentialId);
    assert.notEqual(fresh.credentialId, credential.credentialId);
    assert.deepEqual(await owner.versions.read(id), beforeReset);
    assert.equal((await service.openDataset({ datasetId: id })).joinedDevices.length, 0);
    assert.equal((await owner.ownerAccess.list(id)).size, 0);
    assert.equal((await service.getDatasetHealth({ datasetId: id })).joinedDeviceCount, 0);
    await assert.rejects(
      scout.pullChanges({ datasetId: id, deviceId, afterCursor: 0 }),
      /revoked|disconnect/i
    );
    const stalePush = () =>
      scout.pushDocuments({ datasetId: id, deviceId, documents: [changes[0].document] });
    await assert.rejects(stalePush(), /revoked|disconnect/i);
    const join = key =>
      scout.joinDataset({
        datasetId: id,
        deviceId: 'returning',
        deviceDisplayName: 'Returning scout',
        credentialId: key.credentialId,
        credentialSecret: key.secret,
      });
    await assert.rejects(join(credential), /rejected/);
    await assert.rejects(join(extra), /rejected/);
    await join(saved.credential);
    await assert.rejects(
      scout.pullChanges({ datasetId: id, deviceId, afterCursor: 0 }),
      /revoked|disconnect/i
    );
    await assert.rejects(stalePush(), /revoked|disconnect/i);
    assert.deepEqual(await owner.versions.read(id), beforeReset);
    const provision = key =>
      scout.provisionCleanupAuthority({
        datasetId: id,
        deviceId: 'returning',
        credentialId: key.credentialId,
        credentialSecret: key.secret,
      });
    await denied(provision(oldCleanup));
    await provision(
      await owner.operator.createCleanupCredential({ datasetId: id, operatorDeviceId })
    );
    assert.equal((await owner.ownerAccess.list(id)).size, 1);
    await scout.submitRejoinRecoveryBatch({
      datasetId: id,
      deviceId: 'returning',
      revokedDeviceId: deviceId,
      documents: [
        {
          documentId: 'offline',
          documentType: 'match-scouting-entry',
          scopeKey: '2026test',
          tombstone: false,
          payload: matchScoutingPayload('offline', { eventKey: '2026test' }),
        },
      ],
    });
    assert.deepEqual(await owner.versions.read(id), beforeReset);
    assert.equal((await service.listRejoinBatches({ datasetId: id })).length, 1);
    await owner.ownerAccess.set(id, 'returning', true);
    assert.equal((await owner.ownerAccess.list(id)).size, 1);
    await service.rotateJoinCredential({ datasetId: id });
    await scout.pullChanges({ datasetId: id, deviceId: 'returning', afterCursor: 0 });
    const another = await reset(target.displayName);
    assert.notEqual(another.credentialId, fresh.credentialId);
    assert.equal((await owner.ownerAccess.list(id)).size, 0);
    assert.equal((await service.listRejoinBatches({ datasetId: id })).length, 1);
    console.log('Owner reset, old invites, rejoin review and subsequent rotation passed.');
    let issued;
    const retryService = createBrowserUtilitiesOperatorService(
      {
        ...owner,
        serializeJoinArtifact: input => serializeFirebaseJoinArtifact({ ...input, config }),
        operator: {
          ...owner.operator,
          async createJoinCredential(request) {
            const active = await owner.versions.read(request.datasetId);
            assert.ok(active.version);
            assert.equal(active.documents.length, backup.snapshot.documents.length);
            assert.ok(!issued, 'Retry must reuse the committed invitation');
            issued = await owner.operator.createJoinCredential(request);
            throw new Error('Lost invitation response');
          },
        },
      },
      operatorDeviceId
    );
    await assert.rejects(retryService.createDataset(input), /Lost invitation response/);
    const second = await retryService.createDataset(input);
    assert.equal(second.dataset.datasetId, issued.datasetId);
    assert.equal(second.joinArtifact.credentialId, issued.credentialId);
    assert.notEqual(second.dataset.datasetId, id);
    assert.notEqual(second.joinArtifact.credentialId, credential.credentialId);
    assert.deepEqual(await owner.versions.read(existing.datasetId), unrelated);
    assert.equal((await owner.listOwnedDatasets()).length, 3);
    console.log('Cross-project import with the source offline passed.');
  } finally {
    await Promise.all(getApps().map(deleteApp));
    await vite.close();
  }
}
