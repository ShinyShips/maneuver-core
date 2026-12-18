import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';
import { installBrowserTestEnvironment, MemoryStorage } from './remote-sync-test-browser-env.mjs';
import { matchScoutingPayload } from './remote-sync-document-fixtures.mjs';
import { initializeApp, deleteApp } from 'firebase/app';
import { Bytes, GeoPoint, Timestamp, doc, getFirestore } from 'firebase/firestore';

installBrowserTestEnvironment(new MemoryStorage());
const vite = await createServer({
  configFile: false, appType: 'custom', logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': path.join(process.cwd(), 'src') } },
  server: { middlewareMode: true, hmr: false },
});
let database;
let providerApp;
try {
  const load = name => vite.ssrLoadModule(`/src/core/sync/${name}.ts`);
  const { configureSupportedRemoteSyncBackend } = await load('supportedRemoteSyncBackend');
  const { firebaseSupportedRemoteSyncBackend } = await load('firebase/firebaseSupportedBackend');
  const { createFirebaseBackendConnection } = await load('firebase/firebaseArtifactCodec');
  configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);
  const { createRemoteSyncConnection, saveRemoteSyncConnection } = await load('remoteSyncConnection');
  const { syncScoutingEntries } = await load('remoteSyncEngine');
  const { loadSyncCursor } = await load('remoteSyncCursor');
  const { canonicalDocumentQueue, enqueueScoutingEntryUpsert } = await load('canonicalDocumentQueue');
  const { configureScoutProfileSyncPort } = await load('scoutProfileSyncPort');
  const { createInMemoryScoutProfileSyncPort } = await load('testing/inMemoryScoutProfileSyncPort');
  const { db } = await vite.ssrLoadModule('/src/core/db/database.ts');
  database = db;
  const { configureStrategySnapshotBuilder } = await vite.ssrLoadModule('/src/core/lib/strategySnapshotCache.ts');
  configureStrategySnapshotBuilder(() => ({}));
  let scenarioNumber = 0;

  function scenario(changes) {
    const datasetId = `poisoned-history-${++scenarioNumber}`;
    saveRemoteSyncConnection({
      ...createRemoteSyncConnection({
        datasetId, datasetName: datasetId, credentialId: 'join', credentialSecret: 'secret',
        supportedBackend: createFirebaseBackendConnection({ firebase: { projectId: 'poisoned-history' } }),
      }, { deviceDisplayName: 'Reader' }), deviceId: 'reader',
    });
    const port = createInMemoryScoutProfileSyncPort();
    configureScoutProfileSyncPort(port);
    const requests = [];
    const adapter = {
      async pullChanges(input) {
        requests.push(input.afterCursor);
        await adapter.beforePull?.(input, requests);
        const remaining = changes.filter(change => change.cursor > input.afterCursor);
        const page = remaining.slice(0, input.pageSize);
        return { changes: adapter.preserveNativeValues ? page : structuredClone(page),
          hasMore: remaining.length > input.pageSize };
      },
      async pushDocuments() { throw new Error('Unexpected push'); },
    };
    return { datasetId, port, requests, adapter };
  }

  function profileChange(cursor, { tombstone = false, valid = false, id = 'broken scout' } = {}) {
    const payload = { scout: { name: id, stakes: 0, stakesFromPredictions: 0,
      totalPredictions: 0, correctPredictions: 0, currentStreak: 0, longestStreak: 0,
      detailedCommentsCount: 0, createdAt: 1, lastUpdated: cursor },
    predictions: valid ? [] : [null], achievements: [] };
    return change(cursor, 'scout-profile', id, payload, tombstone);
  }

  function change(cursor, documentType, documentId, payload, tombstone = false) {
    return { cursor, documentType, documentId, operation: tombstone ? 'delete' : 'upsert',
      document: { documentType, documentId, payload, tombstone, revision: cursor,
        updatedAt: cursor, updatedByDeviceId: 'writer',
        ...(documentType === 'match-scouting-entry' ? { scopeKey: '2026miket' } : {}) } };
  }

  const filler = Array.from({ length: 100 }, (_, index) =>
    change(index + 2, 'match-scouting-entry', `filler-${index}`, matchScoutingPayload(`filler-${index}`)));
  const repaired = scenario([profileChange(1), ...filler, profileChange(102, { tombstone: true })]);
  const result = await syncScoutingEntries(repaired.adapter);
  assert.equal(result.cursor, 102, 'a cleanup beyond the first page unblocks cold replay');
  assert.equal(loadSyncCursor(repaired.datasetId), 102);
  assert.equal(await repaired.port.loadProfile('broken scout'), undefined,
    'the malformed historical profile is never installed');
  assert.equal(await db.scoutingData.count(), 100, 'unrelated valid records still catch up');

  const replacement = profileChange(102, { valid: true });
  const replaced = scenario([profileChange(1), ...filler, replacement]);
  await syncScoutingEntries(replaced.adapter);
  assert.deepEqual(await replaced.port.loadProfile('broken scout'), replacement.document.payload,
    'a valid replacement after the page boundary also repairs malformed history');

  const queuedEntry = matchScoutingPayload('pending-local');
  const unresolved = scenario([
    change(1, 'match-scouting-entry', queuedEntry.id, queuedEntry, true),
    profileChange(2),
    // Same ID in a different family must not clear the invalid profile identity.
    change(3, 'match-scouting-entry', 'broken scout', matchScoutingPayload('broken scout')),
  ]);
  enqueueScoutingEntryUpsert(queuedEntry);
  const beforeQueue = canonicalDocumentQueue.list({ datasetId: unresolved.datasetId });
  await assert.rejects(syncScoutingEntries(unresolved.adapter), /prediction 0 must be an object/);
  assert.equal(loadSyncCursor(unresolved.datasetId), 0, 'current invalid data never advances the cursor');
  assert.deepEqual(canonicalDocumentQueue.list({ datasetId: unresolved.datasetId }), beforeQueue,
    'validation finishes before even an earlier valid tombstone can consume queued work');
  assert.equal(await unresolved.port.loadProfile('broken scout'), undefined);

  const failedStorage = scenario([profileChange(1, { valid: true }), profileChange(2, { tombstone: true })]);
  const storageError = new Error('Injected profile persistence failure');
  failedStorage.port.applyRemoteProfileIfUnchanged = async () => { throw storageError; };
  await assert.rejects(syncScoutingEntries(failedStorage.adapter), error => error === storageError,
    'a later tombstone cannot excuse an actual application/storage failure');
  assert.equal(loadSyncCursor(failedStorage.datasetId), 0);

  for (const originallyInvalid of [true, false]) {
    const changes = [profileChange(1, { valid: !originallyInvalid }), profileChange(2, { tombstone: true })];
    const modified = scenario(changes);
    modified.adapter.beforePull = (_input, requests) => {
      if (requests.length === 2) changes[0].document.payload.predictions = [false];
    };
    await assert.rejects(syncScoutingEntries(modified.adapter), /prediction 0 must be an object/,
      'new or changed malformed content during the second read is never silently skipped');
    assert.equal(loadSyncCursor(modified.datasetId), 0);
  }

  const nonFiniteChanges = [profileChange(1), profileChange(2, { tombstone: true })];
  nonFiniteChanges[0].document.payload.predictions = [Number.NaN];
  const nonFinite = scenario(nonFiniteChanges);
  nonFinite.adapter.beforePull = (_input, requests) => {
    if (requests.length === 2) nonFiniteChanges[0].document.payload.predictions = [null];
  };
  await assert.rejects(syncScoutingEntries(nonFinite.adapter), /prediction 0 must be an object/,
    'fingerprints distinguish non-finite Firestore numbers from JSON null');
  assert.equal(loadSyncCursor(nonFinite.datasetId), 0);

  const growingChanges = [profileChange(1), ...filler, profileChange(102, { tombstone: true })];
  const growing = scenario(growingChanges);
  growing.adapter.beforePull = (_input, requests) => {
    if (requests.length === 3) growingChanges.push(profileChange(103, { id: 'new poison' }));
  };
  await assert.rejects(syncScoutingEntries(growing.adapter), /prediction 0 must be an object/);
  assert.equal(loadSyncCursor(growing.datasetId), 102,
    'second pass commits only its validated prefix; a new suffix is separately validated and blocked');
  assert.equal(await growing.port.loadProfile('new poison'), undefined);

  providerApp = initializeApp({ projectId: 'poisoned-history-native-values', apiKey: 'unused' }, 'poisoned-history');
  const firestore = getFirestore(providerApp);
  const nativeValues = [
    ['Timestamp', Timestamp.fromMillis(1000), Timestamp.fromMillis(2000)],
    ['GeoPoint', new GeoPoint(1, 2), new GeoPoint(3, 4)],
    ['Bytes', Bytes.fromUint8Array(new Uint8Array([1])), Bytes.fromUint8Array(new Uint8Array([2]))],
    ['DocumentReference', doc(firestore, 'native/one'), doc(firestore, 'native/two')],
  ];
  for (const [name, nativeValue, differentNativeValue] of nativeValues) {
    const malformed = profileChange(1);
    malformed.document.payload.predictions = [nativeValue];
    const cleanup = profileChange(2, { tombstone: true });
    cleanup.document.payload = null;
    const repairedNative = scenario([malformed, cleanup]);
    repairedNative.adapter.preserveNativeValues = true;
    await syncScoutingEntries(repairedNative.adapter);
    assert.equal(loadSyncCursor(repairedNative.datasetId), 2,
      `${name}: a JSON-safe cleanup repairs non-JSON native provider history`);
    assert.equal(await repairedNative.port.loadProfile('broken scout'), undefined);

    const unresolvedNative = scenario([malformed]);
    unresolvedNative.adapter.preserveNativeValues = true;
    await assert.rejects(syncScoutingEntries(unresolvedNative.adapter), /Canonical document payload is invalid/,
      `${name}: unresolved native values still fail closed`);
    assert.equal(loadSyncCursor(unresolvedNative.datasetId), 0);

    const changedNative = scenario([malformed, cleanup]);
    changedNative.adapter.preserveNativeValues = true;
    changedNative.adapter.beforePull = (_input, requests) => {
      if (requests.length === 2) malformed.document.payload.predictions = [differentNativeValue];
    };
    await assert.rejects(syncScoutingEntries(changedNative.adapter), /Canonical document payload is invalid/,
      `${name}: second-pass changed native content is not covered by the first proof`);
    assert.equal(loadSyncCursor(changedNative.datasetId), 0);
  }

  console.log('Poisoned history catch-up contract passed.');
} finally {
  if (database) await database.delete();
  if (providerApp) await deleteApp(providerApp);
  await vite.close();
}
