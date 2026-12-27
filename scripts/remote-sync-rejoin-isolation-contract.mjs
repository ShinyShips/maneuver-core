import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { installBrowserTestEnvironment, MemoryStorage } from './remote-sync-test-browser-env.mjs';

installBrowserTestEnvironment(new MemoryStorage());
const databaseId = '\0rejoin-isolation-database';
const vite = await createServer({
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  plugins: [{
    name: 'rejoin-isolation-local-storage',
    enforce: 'pre',
    resolveId(id) {
      if (id === '@/core/db/database' || id.replaceAll('\\', '/').endsWith('/src/core/db/database')) return databaseId;
    },
    load(id) {
      if (id !== databaseId) return;
      return `
        import { createInMemorySyncQueueStore } from '@/core/sync/testing/inMemorySyncQueueStore';
        export const syncQueueStore = createInMemorySyncQueueStore();
        const entries = new Map();
        export const db = { scoutingData: {
          get: async id => structuredClone(entries.get(id)),
          toArray: async () => structuredClone([...entries.values()]),
        }};
        export async function applyRemoteScoutingEntryChanges(changes) {
          for (const change of changes) {
            if (change.operation === 'delete') entries.delete(change.documentId);
            else entries.set(change.entry.id, structuredClone(change.entry));
          }
        }
        export const maintainScoutingEntryReplica = applyRemoteScoutingEntryChanges;
        export async function applyRemoteScoutingEntryIfNewer(entry) {
          const { shouldApplyRemoteScoutingEntry } = await import('@/core/sync/scoutingEntryDocuments');
          if (!shouldApplyRemoteScoutingEntry(entries.get(entry.id), entry)) return false;
          entries.set(entry.id, structuredClone(entry));
          return true;
        }
        export async function archiveScoutingEntryReplica(documentIds, archive) {
          const current = documentIds.flatMap(id => entries.has(id) ? [structuredClone(entries.get(id))] : []);
          await archive(current);
          for (const id of documentIds) entries.delete(id);
        }
        export async function saveScoutingEntry(entry) {
          entries.set(entry.id, structuredClone(entry));
          const { enqueueScoutingEntryUpsert } = await import('@/core/sync/canonicalDocumentQueue');
          await enqueueScoutingEntryUpsert(entry);
        }
      `;
    },
  }],
  server: { middlewareMode: true, hmr: false },
});

try {
  const load = path => vite.ssrLoadModule('/src/core/sync/' + path + '.ts');
  const { configureSupportedRemoteSyncBackend } = await load('supportedRemoteSyncBackend');
  const { firebaseSupportedRemoteSyncBackend } = await load('firebase/firebaseSupportedBackend');
  const { createFirebaseBackendConnection } = await load('firebase/firebaseArtifactCodec');
  configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);
  const { createInMemoryRemoteSyncAdapter } = await load('testing/inMemoryRemoteSyncAdapter');
  const { createInMemoryScoutProfileSyncPort } = await load('testing/inMemoryScoutProfileSyncPort');
  const { configureScoutProfileSyncPort } = await load('scoutProfileSyncPort');
  const { createRemoteSyncConnection, saveRemoteSyncConnection, clearRemoteSyncConnection } =
    await load('remoteSyncConnection');
  const { canonicalDocumentQueue } = await load('canonicalDocumentQueue');
  const { createScoutingEntrySyncDocumentCandidate } = await load('scoutingEntryDocuments');
  const { createScoutProfileSyncDocumentCandidate } = await load('scoutProfileDocuments');
  const { syncScoutingEntries } = await load('remoteSyncEngine');
  const { captureRejoinRecoveryContext, preservePostRejoinRecoveryData,
    preparePostRejoinRecoveryBatch, submitPostRejoinRecoveryBatch,
    refreshPostRejoinRecoveryBatchStatus, prepareRejectedRejoinRecoveryEntries } =
    await load('rejoinRecoveryPreparation');
  const { db, saveScoutingEntry } = await vite.ssrLoadModule(databaseId);
  const port = createInMemoryScoutProfileSyncPort();
  configureScoutProfileSyncPort(port);
  const adapter = createInMemoryRemoteSyncAdapter();
  const dataset = await adapter.createDataset({ displayName: 'Recovery isolation', operatorDeviceId: 'operator' });
  const credential = await adapter.createJoinCredential({ datasetId: dataset.datasetId, operatorDeviceId: 'operator' });
  const invitation = {
    datasetId: dataset.datasetId, datasetName: dataset.displayName,
    credentialId: credential.credentialId, credentialSecret: credential.secret,
    supportedBackend: createFirebaseBackendConnection({ firebase: { projectId: 'rejoin-isolation' } }),
  };
  const join = async deviceId => {
    await adapter.joinDataset({ datasetId: dataset.datasetId, deviceId, deviceDisplayName: deviceId,
      credentialId: credential.credentialId, credentialSecret: credential.secret });
    const connection = { ...createRemoteSyncConnection(invitation, { deviceDisplayName: deviceId }), deviceId };
    saveRemoteSyncConnection(connection);
    return connection;
  };
  await join('reviewer');
  const cleanupCredential = await adapter.createCleanupCredential({
    datasetId: dataset.datasetId, operatorDeviceId: 'operator' });
  const reviewer = { datasetId: dataset.datasetId, deviceId: 'reviewer' };
  await adapter.provisionCleanupAuthority({ ...reviewer,
    credentialId: cleanupCredential.credentialId, credentialSecret: cleanupCredential.secret });
  await join('trusted');
  const entry = { id: '2026test::qm1::3314::red', eventKey: '2026test', matchKey: 'qm1',
    matchNumber: 1, teamNumber: 3314, allianceColor: 'red', scoutName: 'Scout A',
    timestamp: 100, gameData: { trustedScore: 3 } };
  const profile = { scout: { name: 'Scout A', stakes: 1, stakesFromPredictions: 0,
    totalPredictions: 0, correctPredictions: 0, currentStreak: 0, longestStreak: 0,
    detailedCommentsCount: 0, createdAt: 1, lastUpdated: 100 }, predictions: [], achievements: [] };
  await adapter.pushDocuments({ datasetId: dataset.datasetId, deviceId: 'trusted', documents: [
    createScoutingEntrySyncDocumentCandidate(entry), createScoutProfileSyncDocumentCandidate(profile),
  ] });
  const revoked = await join('revoked');
  await syncScoutingEntries(adapter);
  const revokedEntry = { ...entry, timestamp: Date.now(), gameData: { unreviewedScore: 999 } };
  const revokedProfile = { ...profile, scout: { ...profile.scout, lastUpdated: Date.now() },
    predictions: [{ id: 'unreviewed', scoutName: 'Scout A', eventKey: '2026test', matchNumber: 1,
      predictedWinner: 'blue', timestamp: Date.now(), verified: false }] };
  await saveScoutingEntry(revokedEntry);
  await port.saveLocalProfile(revokedProfile);
  await adapter.revokeJoinedDevice({ datasetId: dataset.datasetId,
    actorDeviceId: 'reviewer', targetDeviceId: revoked.deviceId });
  await captureRejoinRecoveryContext(revoked);
  await canonicalDocumentQueue.discardDevice(dataset.datasetId, revoked.deviceId);
  clearRemoteSyncConnection();
  const rejoined = await join('rejoined');
  const archiveProfile = port.archiveProfile.bind(port);
  port.archiveProfile = async () => { throw new Error('Interrupted replica reset'); };
  await assert.rejects(() => preservePostRejoinRecoveryData(rejoined), /Interrupted replica reset/,
    'an interrupted reset stops rejoin catch-up instead of permitting untrusted publishing');
  port.archiveProfile = archiveProfile;
  await preservePostRejoinRecoveryData(rejoined);
  assert.equal(await db.scoutingData.get(entry.id), undefined, 'unreviewed match data leaves the live replica');
  assert.equal(await port.loadProfile('Scout A'), undefined, 'unreviewed profile data leaves the live replica');
  await syncScoutingEntries(adapter);
  assert.deepEqual(await db.scoutingData.get(entry.id), entry, 'catch-up rebuilds the trusted match baseline');
  assert.deepEqual(await port.loadProfile('Scout A'), profile, 'catch-up rebuilds the trusted profile baseline');
  const prepared = await preparePostRejoinRecoveryBatch();
  assert.equal(prepared.documents.length, 2, 'both isolated payloads remain explicitly recoverable');
  assert.deepEqual(prepared.documents.find(document => document.documentType === 'scout-profile').payload,
    revokedProfile, 'revoked predictions survive separately from trusted profile state');

  const publishOrdinaryEdits = async phase => {
    const currentEntry = await db.scoutingData.get(entry.id);
    await saveScoutingEntry({ ...currentEntry, timestamp: Date.now(), comments: phase });
    const currentProfile = await port.loadProfile('Scout A');
    await port.saveLocalProfile({ ...currentProfile, scout: { ...currentProfile.scout, lastUpdated: Date.now() },
      achievements: [...currentProfile.achievements, { id: phase, achievementId: phase,
        scoutName: 'Scout A', unlockedAt: Date.now() }] });
    await preservePostRejoinRecoveryData(rejoined);
    assert.equal((await db.scoutingData.get(entry.id)).comments, phase,
      'completed isolation does not delete later ordinary work on repeated sync');
    await syncScoutingEntries(adapter);
    const changes = await adapter.pullChanges({ datasetId: dataset.datasetId, deviceId: 'trusted', afterCursor: 0 });
    const latest = new Map(changes.changes.map(change => [change.documentId, change.document]));
    assert.deepEqual(latest.get(entry.id).payload.gameData, { trustedScore: 3 }, phase + ': edits cannot publish revoked match data');
    assert.deepEqual(latest.get('scout a').payload.predictions, [], phase + ': achievements cannot publish revoked predictions');
  };
  await publishOrdinaryEdits('before-review');
  const [batch] = await submitPostRejoinRecoveryBatch(adapter, prepared);
  await adapter.reviewRejoinRecoveryBatch({ ...reviewer, batchId: batch.batchId,
    decisions: batch.entries.map(item => ({ entryId: item.entryId, action: 'reject' })) });
  await refreshPostRejoinRecoveryBatchStatus(adapter);
  assert.equal(prepareRejectedRejoinRecoveryEntries(batch.batchId).documents.length, 2,
    'submission and holding retain both isolated payloads for privileged reconsideration');
  await publishOrdinaryEdits('after-holding');
  const held = prepareRejectedRejoinRecoveryEntries(batch.batchId);
  assert.deepEqual(held.documents.find(document => document.documentType === 'match-scouting-entry').payload,
    revokedEntry, 'ordinary edits do not mutate the held match recovery copy');
  await adapter.reconsiderRejectedRejoinEntries({ ...reviewer, batchId: batch.batchId,
    entryIds: batch.entries.map(item => item.entryId) });
  await saveScoutingEntry({ ...(await db.scoutingData.get(entry.id)), timestamp: Date.now() + 1000,
    gameData: { queuedAfterReview: true } });
  const queuedProfile = await port.loadProfile('Scout A');
  await port.saveLocalProfile({ ...queuedProfile,
    scout: { ...queuedProfile.scout, lastUpdated: Date.now() + 1000 },
    achievements: [...queuedProfile.achievements, { id: 'queued-only', achievementId: 'queued-only',
      scoutName: 'Scout A', unlockedAt: Date.now() }] });
  await adapter.reviewRejoinRecoveryBatch({ ...reviewer, batchId: batch.batchId,
    decisions: batch.entries.map(item => ({ entryId: item.entryId, action: 'approve', resolution: 'use-submitted' })) });
  await syncScoutingEntries(adapter);
  assert.deepEqual(await db.scoutingData.get(entry.id), revokedEntry,
    'explicit submitted-version approval replaces newer local and queued match data');
  assert.deepEqual(await port.loadProfile('Scout A'), revokedProfile,
    'explicit submitted-version approval replaces rather than merges queued profile state');
  assert.equal((await canonicalDocumentQueue.getHealth()).pendingWrites, 0,
    'replaced queued documents cannot undo the operator decision');
  const largeRecovery = {
    datasetId: dataset.datasetId, revokedDeviceId: revoked.deviceId,
    documents: Array.from({ length: 12 }, (_, index) => createScoutingEntrySyncDocumentCandidate({
      ...revokedEntry, id: `2026test::qm${index + 2}::3314::red`,
      matchKey: `qm${index + 2}`, matchNumber: index + 2,
    })),
  };
  const attemptedIds = [];
  let loseAcknowledgement = true;
  const unreliableAdmission = {
    async submitRejoinRecoveryBatch(input) {
      assert.ok(input.documents.length <= 5, 'the client respects the supported submission bound');
      attemptedIds.push(input.submissionId);
      const result = await adapter.submitRejoinRecoveryBatch(input);
      if (attemptedIds.length === 2 && loseAcknowledgement) {
        loseAcknowledgement = false;
        throw new Error('Connection lost after server commit');
      }
      return result;
    },
  };
  await assert.rejects(() => submitPostRejoinRecoveryBatch(unreliableAdmission, largeRecovery),
    /5 of 12 recovery entries acknowledged.*Retry/, 'partial progress survives a lost second-chunk acknowledgment');
  const progressKey = `maneuver.remoteSync.rejoinRecoveryPendingSubmission.${dataset.datasetId}.${rejoined.deviceId}`;
  const savedProgress = window.localStorage.getItem(progressKey);
  window.localStorage.setItem(progressKey, '{broken');
  await assert.rejects(() => submitPostRejoinRecoveryBatch(unreliableAdmission, largeRecovery),
    /Saved recovery submission progress is unreadable/, 'corrupt progress produces a clear failure');
  assert.equal(window.localStorage.getItem(progressKey), '{broken', 'a corrupt progress record is not silently deleted');
  window.localStorage.setItem(progressKey, savedProgress);
  const retryOne = submitPostRejoinRecoveryBatch(unreliableAdmission, largeRecovery);
  const retryTwo = submitPostRejoinRecoveryBatch(unreliableAdmission, largeRecovery);
  assert.equal(retryOne, retryTwo, 'identical concurrent submissions share one operation');
  const [chunks, duplicateResult] = await Promise.all([retryOne, retryTwo]);
  assert.deepEqual(chunks, duplicateResult);
  assert.deepEqual(chunks.map(chunk => chunk.entries.length), [5, 5, 2], 'all 12 entries are submitted automatically');
  assert.equal(attemptedIds[1], attemptedIds[2], 'an uncertain chunk retries its immutable submission identity');
  assert.equal(attemptedIds.filter(id => id === attemptedIds[0]).length, 1, 'acknowledged chunks are not resubmitted');
  const allBatches = await adapter.listRejoinRecoveryBatches(reviewer);
  assert.equal(allBatches.length, 4, 'the server retains the held batch plus exactly three new chunks');
  await assert.rejects(() => adapter.submitRejoinRecoveryBatch({
    datasetId: dataset.datasetId, deviceId: rejoined.deviceId, revokedDeviceId: revoked.deviceId,
    submissionId: chunks[0].batchId, documents: largeRecovery.documents.slice(1, 6),
  }), /already belongs to different data/, 'a reused submission identity cannot replace the original review payloads');
  await join('other-submitter');
  await assert.rejects(() => adapter.submitRejoinRecoveryBatch({
    datasetId: dataset.datasetId, deviceId: 'other-submitter', revokedDeviceId: revoked.deviceId,
    submissionId: chunks[0].batchId, documents: largeRecovery.documents.slice(0, 5),
  }), /already belongs to different data/, 'another device cannot obtain an existing batch through retry admission');
  await assert.rejects(() => adapter.getSubmittedRejoinRecoveryBatch({
    datasetId: dataset.datasetId, deviceId: 'other-submitter', batchId: chunks[0].batchId,
  }), /was not submitted by/, 'another device cannot read submitted payloads');

  saveRemoteSyncConnection(rejoined);
  const firstEdit = { ...revokedProfile, scout: { ...revokedProfile.scout, stakes: 7, lastUpdated: Date.now() + 2000 } };
  const concurrentEdit = { ...firstEdit, scout: { ...firstEdit.scout, stakes: 9, lastUpdated: Date.now() + 3000 } };
  await port.saveLocalProfile(firstEdit);
  const racingAdapter = {
    pullChanges: adapter.pullChanges.bind(adapter),
    async pushDocuments(input) {
      const response = await adapter.pushDocuments(input);
      await port.saveLocalProfile(concurrentEdit);
      return response;
    },
  };
  await syncScoutingEntries(racingAdapter);
  assert.deepEqual(await port.loadProfile('Scout A'), concurrentEdit,
    'a local profile edit while push is in flight survives the older server response');
  assert.equal((await canonicalDocumentQueue.list({ datasetId: dataset.datasetId })).length, 1,
    'the newer profile edit retains its own queued intent');
  await syncScoutingEntries(adapter);
  const concurrentChanges = await adapter.pullChanges({ datasetId: dataset.datasetId, deviceId: 'trusted', afterCursor: 0 });
  const latestProfile = concurrentChanges.changes.filter(item => item.documentType === 'scout-profile').at(-1);
  assert.deepEqual(latestProfile.document.payload, concurrentEdit,
    'the following sync publishes the newer edit rather than the old echo');

  const remoteAchievement = { id: 'remote-pull', achievementId: 'remote-pull', scoutName: 'Scout A', unlockedAt: Date.now() };
  await adapter.pushDocuments({ datasetId: dataset.datasetId, deviceId: 'trusted', documents: [
    createScoutProfileSyncDocumentCandidate({ ...concurrentEdit, achievements: [remoteAchievement] }),
  ] });
  const localAchievement = { ...remoteAchievement, id: 'concurrent-pull', achievementId: 'concurrent-pull' };
  const applyIfUnchanged = port.applyRemoteProfileIfUnchanged.bind(port);
  let editDuringPull = true;
  port.applyRemoteProfileIfUnchanged = async (payload, expected) => {
    if (editDuringPull) {
      editDuringPull = false;
      await port.saveLocalProfile({ ...concurrentEdit, achievements: [localAchievement] });
    }
    return applyIfUnchanged(payload, expected);
  };
  await syncScoutingEntries(adapter);
  port.applyRemoteProfileIfUnchanged = applyIfUnchanged;
  assert.deepEqual((await port.loadProfile('Scout A')).achievements.map(item => item.id).sort(),
    ['concurrent-pull', 'remote-pull'], 'normal catch-up retries reconciliation when local profile changes before commit');

  const firstMatchEdit = { ...revokedEntry, timestamp: Date.now() + 4000, gameData: { first: true } };
  const concurrentMatchEdit = { ...firstMatchEdit, timestamp: Date.now() + 5000, gameData: { latest: true } };
  await saveScoutingEntry(firstMatchEdit);
  await syncScoutingEntries({
    pullChanges: adapter.pullChanges.bind(adapter),
    async pushDocuments(input) {
      const response = await adapter.pushDocuments(input);
      await saveScoutingEntry(concurrentMatchEdit);
      return response;
    },
  });
  assert.deepEqual(await db.scoutingData.get(entry.id), concurrentMatchEdit,
    'an older match push response cannot overwrite a newer local match correction');
  assert.equal((await canonicalDocumentQueue.list({ datasetId: dataset.datasetId })).length, 1,
    'match push acknowledgments also retain the newer queued version');
  await syncScoutingEntries(adapter);
  const matchChanges = await adapter.pullChanges({ datasetId: dataset.datasetId, deviceId: 'trusted', afterCursor: 0 });
  assert.deepEqual(matchChanges.changes.filter(item => item.documentId === entry.id).at(-1).document.payload,
    concurrentMatchEdit, 'the next replay publishes the surviving match edit');
  console.log('Post-rejoin live-replica isolation contract passed.');
} finally {
  await vite.close();
}
