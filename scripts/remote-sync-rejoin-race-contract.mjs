import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { installBrowserTestEnvironment, MemoryStorage } from './remote-sync-test-browser-env.mjs';

installBrowserTestEnvironment(new MemoryStorage());
// Vite loads Dexie's CommonJS build here. Load the same one so transactions are shared.
const Dexie = createRequire(import.meta.url)('dexie');
const vite = await createServer({
  configFile: false, appType: 'custom', logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true, hmr: false },
});
const databases = [];
let phase = 'setup';
try {
  const load = path => vite.ssrLoadModule('/src/' + path + '.ts');
  const { db, pitDB, saveScoutingEntry, archiveScoutingEntryReplica, applyRemoteScoutingEntryIfNewer } =
    await load('core/db/database');
  const { gamificationDB } = await load('game-template/gamification/database');
  databases.push(db, pitDB, gamificationDB);
  await Promise.all(databases.map(database => database.open()));
  const { configureStrategySnapshotBuilder } = await load('core/lib/strategySnapshotCache');
  configureStrategySnapshotBuilder(entries => ({ testTimestamps: entries.map(entry => entry.timestamp).sort() }));
  const { createScoutProfileSyncAdapter } = await load('game-template/gamification/scoutProfileSyncAdapter');
  const { configureScoutProfileSyncPort } = await load('core/sync/scoutProfileSyncPort');
  const port = createScoutProfileSyncAdapter();
  configureScoutProfileSyncPort(port);
  const { configureSupportedRemoteSyncBackend } = await load('core/sync/supportedRemoteSyncBackend');
  const { firebaseSupportedRemoteSyncBackend } = await load('core/sync/firebase/firebaseSupportedBackend');
  const { createFirebaseBackendConnection } = await load('core/sync/firebase/firebaseArtifactCodec');
  configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);
  const { createRemoteSyncConnection, saveRemoteSyncConnection } = await load('core/sync/remoteSyncConnection');
  const { canonicalDocumentQueue } = await load('core/sync/canonicalDocumentQueue');
  const { captureRejoinRecoveryContext, preservePostRejoinRecoveryData,
    preparePostRejoinRecoveryBatch } = await load('core/sync/rejoinRecoveryPreparation');
  const revoked = createRemoteSyncConnection({
    datasetId: 'race-dataset', datasetName: 'Race test',
    supportedBackend: createFirebaseBackendConnection({ firebase: { projectId: 'race-test' } }),
  }, { deviceDisplayName: 'revoked' });
  saveRemoteSyncConnection(revoked);
  const originalEntry = {
    id: '2026test::qm1::3314::red', eventKey: '2026test', matchKey: 'qm1', matchNumber: 1,
    teamNumber: 3314, allianceColor: 'red', scoutName: 'Alice', timestamp: Date.now(), gameData: { score: 1 },
  };
  const originalProfile = profile('Alice', 1);
  phase = 'initial match write';
  await saveScoutingEntry(originalEntry);
  phase = 'initial profile write';
  await gamificationDB.scouts.put(originalProfile.scout);
  await captureRejoinRecoveryContext(revoked);
  const rejoined = { ...revoked, deviceId: 'rejoined' };
  saveRemoteSyncConnection(rejoined);

  // Pause after enumeration has read the old versions, before isolation starts.
  const enumerated = deferred();
  const resumeEnumeration = deferred();
  const loadAllProfiles = port.loadAllProfiles.bind(port);
  port.loadAllProfiles = async () => {
    const snapshots = await loadAllProfiles();
    enumerated.resolve();
    await resumeEnumeration.promise;
    return snapshots;
  };
  phase = 'capture enumeration';
  const preservation = preservePostRejoinRecoveryData(rejoined);
  await enumerated.promise;
  const latestEntry = { ...originalEntry, timestamp: Date.now(), gameData: { score: 99 } };
  const latestProfile = profile('Alice', 99);
  phase = 'concurrent match write';
  await saveScoutingEntry(latestEntry);
  phase = 'concurrent profile write';
  await gamificationDB.scouts.put(latestProfile.scout);
  resumeEnumeration.resolve();
  phase = 'atomic isolation';
  await preservation;
  port.loadAllProfiles = loadAllProfiles;
  const prepared = await preparePostRejoinRecoveryBatch();
  assert.deepEqual(prepared.documents.find(item => item.documentType === 'match-scouting-entry').payload,
    latestEntry, 'a match correction during capture survives in the durable recovery batch');
  assert.deepEqual(prepared.documents.find(item => item.documentType === 'scout-profile').payload,
    latestProfile, 'a profile correction during capture survives in the durable recovery batch');
  assert.equal(await db.scoutingData.get(originalEntry.id), undefined);
  assert.equal(await port.loadProfile('Alice'), undefined);
  assert.equal((await canonicalDocumentQueue.list()).length, 0, 'only isolated versions leave the normal upload queue');
  console.log('Concurrent match/profile capture retained latest payloads.');

  // A failed synchronous archive must abort deletion in BOTH real providers.
  await saveScoutingEntry(latestEntry);
  await gamificationDB.scouts.put(latestProfile.scout);
  const queuedBeforeFailure = await canonicalDocumentQueue.list();
  const quotaFailure = () => { throw new Error('archive quota exceeded'); };
  await assert.rejects(archiveScoutingEntryReplica([latestEntry.id], quotaFailure), /quota exceeded/);
  await assert.rejects(port.archiveProfile('Alice', quotaFailure), /quota exceeded/);
  assert.deepEqual(await db.scoutingData.get(latestEntry.id), latestEntry);
  assert.deepEqual(await port.loadProfile('Alice'), latestProfile);
  assert.deepEqual(await canonicalDocumentQueue.list(), queuedBeforeFailure, 'archive failure retains pending work');
  console.log('Failed archive retains both live payloads and pending notifications.');

  // Edits queued while deletion is in progress belong to the next version. Neither
  // their payload nor their outbox notification may be erased by the older removal.
  phase = 'writes after atomic removal';
  const nextEntry = { ...latestEntry, comments: 'after archive' };
  let nextMatchWrite;
  await archiveScoutingEntryReplica([latestEntry.id], entries => {
    assert.deepEqual(entries, [latestEntry]);
    nextMatchWrite = Dexie.ignoreTransaction(() => saveScoutingEntry(nextEntry));
  });
  await nextMatchWrite;
  const nextProfile = profile('Alice', 123);
  let nextProfileWrite;
  await port.archiveProfile('Alice', payload => {
    assert.deepEqual(payload, latestProfile);
    nextProfileWrite = Dexie.ignoreTransaction(() => gamificationDB.scouts.put(nextProfile.scout));
  });
  await nextProfileWrite;
  assert.deepEqual(await db.scoutingData.get(latestEntry.id), nextEntry);
  assert.deepEqual(await port.loadProfile('Alice'), nextProfile);
  assert.deepEqual((await canonicalDocumentQueue.list()).map(item => item.documentType).sort(),
    ['match-scouting-entry', 'scout-profile'], 'writes after removal retain both queue notifications');

  // A waiting remote transaction must not suppress an already active LOCAL one.
  phase = 'independent local notification';
  const localEntered = deferred();
  const releaseLocal = deferred();
  const notifications = [];
  port.subscribeLocalChanges(name => notifications.push(name));
  const localEdit = gamificationDB.transaction('rw', gamificationDB.scouts, () => {
    localEntered.resolve();
    return Dexie.waitFor(releaseLocal.promise).then(() =>
      gamificationDB.scouts.update('Alice', { stakes: 456 })
    );
  });
  await localEntered.promise;
  const remoteWrite = Dexie.ignoreTransaction(() => port.applyRemoteProfile(profile('Bob', 2)));
  releaseLocal.resolve();
  await Promise.all([localEdit, remoteWrite]);
  assert.deepEqual(notifications, ['Alice'], 'only the independent committed local edit emits a notification');
  assert.equal((await port.loadProfile('Alice')).scout.stakes, 456);

  // If deletion itself fails after the durable archive, a retry must read a newer
  // local version rather than deleting it using the earlier saved snapshot.
  phase = 'failed deletion and retry';
  await captureRejoinRecoveryContext(rejoined);
  const secondRejoin = { ...rejoined, deviceId: 'rejoined-again' };
  saveRemoteSyncConnection(secondRejoin);
  const rejectDeletion = (_key, scout) => {
    if (scout.name === 'Alice') throw new Error('injected deletion failure');
  };
  gamificationDB.scouts.hook('deleting', rejectDeletion);
  await assert.rejects(preservePostRejoinRecoveryData(secondRejoin), /injected deletion failure/);
  gamificationDB.scouts.hook('deleting').unsubscribe(rejectDeletion);
  assert.equal((await port.loadProfile('Alice')).scout.stakes, 456, 'the profile transaction rolled back');
  const retryProfile = profile('Alice', 789);
  await gamificationDB.scouts.put(retryProfile.scout);
  await preservePostRejoinRecoveryData(secondRejoin);
  const retried = await preparePostRejoinRecoveryBatch();
  assert.deepEqual(retried.documents.find(item => item.documentId === 'alice').payload, retryProfile,
    'retry updates the durable recovery copy before deleting the newer local version');
  assert.equal(await port.loadProfile('Alice'), undefined);

  phase = 'atomic incoming match precedence';
  const localMatch = { ...originalEntry, timestamp: 5000, gameData: { score: 5000 } };
  const staleIncoming = { ...originalEntry, timestamp: 4000, gameData: { score: 4000 } };
  const localWrite = saveScoutingEntry(localMatch);
  const staleApply = applyRemoteScoutingEntryIfNewer(staleIncoming);
  await localWrite;
  assert.equal(await staleApply, false, 'a queued newer local write wins before incoming precedence is checked');
  assert.deepEqual(await db.scoutingData.get(localMatch.id), localMatch);
  const queuedLocal = await canonicalDocumentQueue.list();
  const newerIncoming = { ...originalEntry, timestamp: 6000, gameData: { score: 6000 } };
  assert.equal(await applyRemoteScoutingEntryIfNewer(newerIncoming), true);
  assert.deepEqual(await db.scoutingData.get(localMatch.id), newerIncoming);
  assert.deepEqual(await canonicalDocumentQueue.list(), queuedLocal, 'remote application never emits a local outbox intent');
  assert.deepEqual((await db.strategySnapshots.get('3314::2026test')).testTimestamps, [6000],
    'the accepted remote write updates its derived projection');
  const correctedLocal = { ...localMatch, lastCorrectedAt: 7000, correctionCount: 1 };
  await saveScoutingEntry(correctedLocal);
  assert.equal(await applyRemoteScoutingEntryIfNewer({ ...newerIncoming, timestamp: 9000 }), false,
    'correction precedence is preserved even when the remote base timestamp is higher');
  assert.deepEqual(await db.scoutingData.get(localMatch.id), correctedLocal);
  console.log('Post-rejoin IndexedDB concurrent capture and archive failure contract passed.');
} catch (error) {
  console.error('Race contract failed during:', phase);
  throw error;
} finally {
  for (const database of databases) await database.delete();
  await vite.close();
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function profile(name, stakes) {
  return { scout: { name, stakes, stakesFromPredictions: 0, totalPredictions: 0,
    correctPredictions: 0, currentStreak: 0, longestStreak: 0, detailedCommentsCount: 0,
    createdAt: 1, lastUpdated: Date.now() }, predictions: [], achievements: [] };
}
