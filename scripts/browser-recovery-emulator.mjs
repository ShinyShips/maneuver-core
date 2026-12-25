import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deleteApp, getApp, getApps } from 'firebase/app';
import { createHash } from 'node:crypto';
import { getAuth } from 'firebase/auth';
import { collection, deleteDoc, doc, getDocs, getFirestore, runTransaction } from 'firebase/firestore';
import { createServer } from 'vite';
import { matchScoutingPayload } from './remote-sync-document-fixtures.mjs';

export let sourceBackupJson;
const projectId = 'demo-browser-recovery';
assert.equal(process.env.GCLOUD_PROJECT, projectId);
const host = '127.0.0.1';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, host + ':18080');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, host + ':19099');
const config = {
  firebase: { projectId, apiKey: 'local-dev-api-key', appId: 'recovery-test' },
  firestoreEmulator: { host, port: 18080 },
  authEmulator: { host, port: 19099 },
};
const vite = await createServer({
  appType: 'custom',
  configFile: false,
  logLevel: 'error',
  resolve: { alias: { '@': process.cwd().replaceAll('\\', '/') + '/src' } },
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
});

try {
  const { createFirebaseUtilitiesBackend } = await vite.ssrLoadModule(
    '/src/core/sync/firebase/firebaseUtilitiesBackend.ts'
  );
  const { createFirebaseScoutRemoteSyncClient, createFirebaseCleanupDeviceClient } =
    await vite.ssrLoadModule('/src/core/sync/firebase/firebaseRemoteSyncAdapter.ts');
  const owner = createFirebaseUtilitiesBackend({ ...config, appName: 'owner' });
  await owner.createEmulatorOperator('owner@example.test', 'test-password');
  const operatorDeviceId = 'owner-console';
  const { datasetId } = await owner.operator.createDataset({
    displayName: 'Recovery test',
    teamNumber: 6328,
    season: 2026,
    operatorDeviceId,
  });
  const invite = await owner.operator.createJoinCredential({ datasetId, operatorDeviceId });
  const scout = createFirebaseScoutRemoteSyncClient({ ...config, appName: 'scout' });
  const deviceId = 'scout-device';
  await scout.joinDataset({
    datasetId,
    deviceId,
    deviceDisplayName: 'Scout',
    credentialId: invite.credentialId,
    credentialSecret: invite.secret,
  });
  const push = (...ids) =>
    scout.pushDocuments({
      datasetId,
      deviceId,
      documents: ids.map(documentId => ({
        documentId,
        documentType: 'match-scouting-entry',
        scopeKey: '2026miket',
        tombstone: false,
        payload: matchScoutingPayload(documentId),
      })),
    });
  await push('a', 'b');
  const root = 'projects/' + projectId + '/databases/(default)/documents';
  const path = '/datasets/' + datasetId;
  const token = await getAuth(getApp('owner')).currentUser.getIdToken();
  const scoutToken = await getAuth(getApp('scout')).currentUser.getIdToken();
  async function rest(route, body, expected = 200, identity = token) {
    const response = await fetch('http://127.0.0.1:18080/v1/' + root + route, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + identity, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, expected, JSON.stringify(data));
    return data;
  }
  const cursor = await rest(path + '/metadata/cursor');
  const page = (offset, readTime) =>
    rest(path + ':runQuery', {
      structuredQuery: {
        from: [{ collectionId: 'documents' }],
        orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
        limit: 1,
        offset,
      },
      readTime,
    });
  const first = await page(0, cursor.updateTime);
  await push('aa');
  const second = await page(1, cursor.updateTime);
  assert.equal((await page(1))[0].document.fields.documentId.stringValue, 'aa');
  assert.deepEqual(
    [first, second].map(rows => rows[0].document.fields.documentId.stringValue),
    ['a', 'b']
  );

  const versions = owner.versions;
  const manager = createFirebaseCleanupDeviceClient({ ...config, appName: 'scout' });
  await assert.rejects(() => manager.captureBackup(datasetId), /permission.denied/i);
  await owner.ownerAccess.set(datasetId, deviceId, true);
  const delegated = await manager.captureBackup(datasetId);
  assert.equal(delegated.cursor, 3);
  assert.equal(delegated.documents.length, 3);
  assert.ok(Math.abs(Date.now() - delegated.cutoff) < 60000);
  assert.ok(!('ownerUid' in delegated.dataset));
  await owner.ownerAccess.set(datasetId, deviceId, false);
  await assert.rejects(() => manager.captureBackup(datasetId), /permission.denied/i);
  const captured = await versions.capture(datasetId);
  assert.equal(captured.dataset.datasetId, datasetId);
  assert.equal(captured.source, projectId);
  const snapshot = await versions.read(datasetId);
  const attempt = await versions.stage(snapshot, 'backup-1', 'Test backup');
  const staged = path + '/versions/' + attempt.id + '/documents/match-scouting-entry_a';
  await rest(staged, undefined, 403, scoutToken);
  await push('c');
  assert.equal(await versions.activate(attempt), 'changed');
  const latest = await versions.read(datasetId);
  assert.equal(latest.cursor, 4);
  assert.equal(latest.version, null);
  await versions.abandon(attempt);
  await assert.rejects(() => versions.activate(attempt), /not sealed/);
  await assert.rejects(
    () => versions.stage(latest, 'bad', 'Incomplete', latest.documents.slice(1)),
    /incomplete/
  );
  const replacement = latest.documents.map(record =>
    record.documentId === 'a'
      ? { ...record, payload: { ...record.payload, comments: 'Restored from file' } }
      : record
  );
  await scout.pullChanges({ datasetId, deviceId, afterCursor: 4 });
  const retry = await versions.stage(latest, 'backup-1', 'Test backup', replacement);
  const pointer = root + path + '/metadata/cursor';
  const switchWrite = {
    update: {
      name: pointer,
      fields: {
        activeVersion: { stringValue: retry.id },
        currentCursor: { integerValue: '8' },
      },
    },
  };
  await rest(':commit', { writes: [switchWrite] }, 403, scoutToken);
  await rest(':commit', { writes: [switchWrite] }, 403);
  const legacyChange = await rest(path + '/document_changes/4');

  const other = await versions.stage(latest, 'backup-2', 'Other tab');
  assert.equal(await versions.activate(retry), 'activated');
  assert.equal(await versions.activate(retry), 'activated');
  assert.equal(await versions.activate(other), 'changed');
  await rest(path + '/documents/match-scouting-entry_a', undefined, 403, scoutToken);
  // A device that hasn't noticed the restore may still write to the old version.
  const oldFields = legacyChange.fields.document.mapValue.fields;
  const oldRecord = {
    ...oldFields,
    documentId: { stringValue: 'stale' },
    updatedAt: { integerValue: String(Date.now()) },
    lastChangeCursor: { integerValue: '9' },
  };
  oldRecord.payload.mapValue.fields.id = oldRecord.documentId;
  const oldChange = {
    ...legacyChange.fields,
    document: { mapValue: { fields: oldRecord } },
    documentId: oldRecord.documentId,
    changedAt: oldRecord.updatedAt,
    cursor: oldRecord.lastChangeCursor,
  };
  await rest(
    ':commit',
    {
      writes: [
        {
          update: {
            name: root + path + '/documents/match-scouting-entry_stale',
            fields: oldRecord,
          },
        },
        { update: { name: root + path + '/document_changes/9', fields: oldChange } },
        { update: { name: pointer, fields: { currentCursor: oldChange.cursor } } },
      ],
    },
    403,
    scoutToken
  );
  const pull = afterCursor => scout.pullChanges({ datasetId, deviceId, afterCursor });
  await assert.rejects(() => push('stale-client'), /restored during sync/);
  const restored = await pull(4);
  assert.deepEqual(restored.changes.map(row => row.documentId).sort(), ['a', 'aa', 'b', 'c']);
  assert.ok(restored.changes.every(row => row.authoritativeReplacement?.sourceId === 'backup-1'));
  assert.equal(
    restored.changes.find(row => row.documentId === 'a').document.payload.comments,
    'Restored from file'
  );
  assert.equal(restored.nextCursor, 8);
  await push('new');
  assert.deepEqual(
    (await pull(8)).changes.map(row => row.documentId),
    ['new']
  );
  assert.equal(
    (await scout.getJoinedDatasetOverview({ datasetId, deviceId })).recentRestoreEvents.length,
    1
  );
  const again = await versions.read(datasetId);
  assert.equal(again.version, retry.id);
  assert.equal(again.cursor, 9);
  assert.equal(again.documents.length, 5);
  assert.equal(
    await versions.activate(await versions.stage(again, 'backup-3', 'Third')),
    'activated'
  );
  assert.equal((await pull(9)).changes.length, 5);
  async function checkLiveCount(expected) {
    const health = await owner.operator.getDatasetHealth(datasetId);
    const overview = await scout.getJoinedDatasetOverview({ datasetId, deviceId });
    assert.equal(health.documentCount, expected, 'Owner count excludes tombstones');
    assert.equal(overview.summary.documentCount, expected, 'Scout count excludes tombstones');
  }
  await checkLiveCount(5);
  await owner.ownerAccess.client.cleanupCanonicalDocuments({
    datasetId,
    deviceId: 'team-owner',
    targets: again.documents.map(({ documentType, documentId }) => ({ documentType, documentId })),
  });
  const cleanup = await pull(14);
  assert.equal(cleanup.changes.length, 5);
  assert.ok(cleanup.changes.every(row => row.operation === 'tombstone'));
  assert.equal((await owner.ownerAccess.client.listCleanupRecords(datasetId)).length, 0);
  await checkLiveCount(0);
  const { makeBackup, parseBackup, serializeBackup } = await vite.ssrLoadModule(
    '/src/core/sync/browserBackup.ts'
  );
  const { prepareRestore } = await vite.ssrLoadModule('/src/core/sync/browserRestore.ts');
  sourceBackupJson = serializeBackup(makeBackup(captured));
  const file = parseBackup(sourceBackupJson);
  const session = await prepareRestore(
    versions,
    captured.dataset,
    file,
    captured.dataset.displayName
  );
  await push('during-restore');
  await session.commit('saved');
  const after = await versions.read(datasetId);
  assert.deepEqual(
    after.documents
      .filter(row => !row.tombstone)
      .map(row => row.documentId)
      .sort(),
    ['a', 'aa', 'b', 'during-restore']
  );
  await pull(19);
  const correction = async comments =>
    scout.pushDocuments({
      datasetId,
      deviceId,
      documents: [
        {
          documentId: 'a',
          documentType: 'match-scouting-entry',
          scopeKey: '2026miket',
          tombstone: false,
          payload: matchScoutingPayload('a', {
            comments,
            isCorrected: true,
            correctionCount: 2,
            timestamp: Date.now(),
          }),
        },
      ],
    });
  const race = await prepareRestore(versions, captured.dataset, file, captured.dataset.displayName);
  await correction('Late edit');
  await race.commit('saved');
  const reviews = versions.reviews;
  const [pending] = await reviews.list(datasetId);
  assert.equal(pending.proposed.payload.comments, 'Late edit');
  assert.equal(pending.current.payload.comments, undefined);
  await assert.rejects(() => manager.reviews.list(datasetId), /permission.denied/i);
  await owner.ownerAccess.set(datasetId, deviceId, true);
  const [delegatedReview] = await manager.reviews.list(datasetId);
  await owner.ownerAccess.set(datasetId, deviceId, false);
  await assert.rejects(
    () => manager.reviews.decide(delegatedReview, 'accept'),
    /permission.denied/i
  );
  await owner.ownerAccess.set(datasetId, deviceId, true);
  await manager.reviews.decide(delegatedReview, 'accept');
  await assert.rejects(() => reviews.decide(pending, 'reject'));
  assert.equal((await reviews.list(datasetId)).length, 0);
  assert.equal(
    (await versions.read(datasetId)).documents.find(row => row.documentId === 'a').payload.comments,
    'Late edit'
  );
  await pull(0);
  const proposal = {
    documentType: 'match-scouting-entry',
    documentId: 'a',
    scopeKey: '2026miket',
    payload: matchScoutingPayload('a', { comments: 'Offline edit' }),
    submissionId: crypto.randomUUID(),
  };
  await scout.submitRestoreEdit(datasetId, deviceId, proposal);
  await scout.submitRestoreEdit(datasetId, deviceId, proposal);
  await assert.rejects(
    () =>
      scout.submitRestoreEdit(datasetId, deviceId, {
        ...proposal,
        payload: matchScoutingPayload('a', { comments: 'Changed retry' }),
      }),
    /already used/
  );
  const pendingOffline = await reviews.list(datasetId);
  assert.equal(pendingOffline.length, 1);
  await correction('A newer correction');
  await assert.rejects(() => reviews.decide(pendingOffline[0], 'accept'), /changed/);
  const [fresh] = await reviews.list(datasetId);
  assert.equal(fresh.current.payload.comments, 'A newer correction');
  await reviews.decide(fresh, 'reject');
  assert.equal((await reviews.list(datasetId)).length, 0);
  await scout.submitRestoreEdit(datasetId, deviceId, proposal);
  assert.equal((await reviews.list(datasetId)).length, 0);
  assert.equal(
    (await versions.read(datasetId)).documents.find(row => row.documentId === 'a').payload.comments,
    'A newer correction'
  );
  const deletionSession = await prepareRestore(
    versions,
    captured.dataset,
    file,
    captured.dataset.displayName
  );
  await owner.ownerAccess.client.cleanupCanonicalDocuments({
    datasetId,
    deviceId: 'team-owner',
    targets: [{ documentType: 'match-scouting-entry', documentId: 'b' }],
  });
  await deletionSession.commit('saved');
  const [deletion] = await manager.reviews.list(datasetId);
  assert.equal(deletion.proposed.tombstone, true);
  await manager.reviews.decide(deletion, 'accept');
  assert.ok(
    (await versions.read(datasetId)).documents.find(row => row.documentId === 'b').tombstone
  );
  await pull(0);
  const twice = await prepareRestore(
    versions,
    captured.dataset,
    file,
    captured.dataset.displayName
  );
  await correction('First correction');
  await correction('Second correction');
  await twice.commit('saved');
  const changes = await reviews.list(datasetId);
  assert.deepEqual(changes.map(row => row.proposed.payload.comments).sort(), [
    'First correction',
    'Second correction',
  ]);
  const later = await prepareRestore(
    versions,
    captured.dataset,
    file,
    captured.dataset.displayName
  );
  await later.commit('saved');
  assert.equal((await reviews.list(datasetId)).length, 2);
  await assert.rejects(() => reviews.decide(changes[0], 'accept'), /changed|permission.denied/i);
  const interrupted = await prepareRestore(
    versions,
    captured.dataset,
    file,
    captured.dataset.displayName
  );
  const originalStage = versions.reviews.stage.bind(versions.reviews);
  versions.reviews.stage = async (...args) => {
    await originalStage(...args);
    throw new Error('Closed tab');
  };
  await pull(0);
  await correction('During staging');
  await assert.rejects(interrupted.commit('saved'), /Closed tab/);
  const restarted = new versions.constructor(
    (await import('firebase/firestore')).getFirestore(getApp('owner'))
  );
  const unfinished = await restarted.unfinished(datasetId);
  const interruptedAttempt = unfinished.find(item => item.digest && item.state === 'staging');
  assert.ok(interruptedAttempt);
  await push('late', 'removed-before-resume');
  await owner.ownerAccess.client.cleanupCanonicalDocuments({
    datasetId,
    deviceId: 'team-owner',
    targets: [{ documentType: 'match-scouting-entry', documentId: 'removed-before-resume' }],
  });
  const resume = await prepareRestore(
    restarted,
    captured.dataset,
    file,
    captured.dataset.displayName,
    interruptedAttempt
  );
  await resume.commit('saved');
  const resumedView = await restarted.read(datasetId);
  assert.ok(resumedView.documents.some(d => d.documentId === 'late' && !d.tombstone));
  assert.ok(
    resumedView.documents.some(d => d.documentId === 'removed-before-resume' && d.tombstone)
  );
  assert.ok(
    (await reviews.list(datasetId)).some(r => r.proposed.payload.comments === 'During staging')
  );
  await assert.rejects(restarted.discard({ datasetId, id: resumedView.version }), /published/i);
  const deleteRow = (id, expected, auth) =>
    rest(
      ':commit',
      {
        writes: [{ delete: root + path + '/versions/' + id + '/documents/match-scouting-entry_a' }],
      },
      expected,
      auth
    );
  await deleteRow(resumedView.version, 403, token);
  await deleteRow(interruptedAttempt.id, 403, scoutToken);
  // Simulate closing the tab after just one deletion.
  await deleteRow(interruptedAttempt.id, 200, token);
  await restarted.discard(interruptedAttempt);
  await restarted.discard(interruptedAttempt);
  assert.ok(
    !(await restarted.unfinished(datasetId)).some(item => item.id === interruptedAttempt.id)
  );
  assert.deepEqual(await restarted.read(datasetId), resumedView);
  assert.equal((await reviews.list(datasetId)).length, 3);
  console.log('Interrupted restore, reconciliation and cleanup passed.');
  console.log('Versioned restore and continued sync passed.');

  const repairFile = makeBackup(await restarted.capture(datasetId));
  await owner.ownerAccess.client.cleanupCanonicalDocuments({
    datasetId,
    deviceId: 'team-owner',
    targets: [{ documentType: 'match-scouting-entry', documentId: 'late' }],
  });
  const prior = await restarted.read(datasetId);
  await pull(prior.cursor);
  const repair = await prepareRestore(
    restarted,
    captured.dataset,
    repairFile,
    captured.dataset.displayName
  );
  const { getFirestore } = await import('firebase/firestore');
  const unauthorized = new versions.constructor(getFirestore(getApp('scout')));
  const saved = repairFile.snapshot.documents.find(row => row.documentId === 'late');
  const live = prior.documents.find(row => row.documentId === 'late');
  await assert.rejects(
    () =>
      unauthorized.repair(prior, 'browser-test', 'Repair', {
        ...saved,
        revision: live.revision + 1,
      }),
    /permission.denied|insufficient permissions/i
  );
  await repair.commit('saved');
  await assert.rejects(() => push('late'), /restored during sync/);
  const delta = await pull(prior.cursor);
  assert.deepEqual(
    delta.changes.map(row => row.documentId),
    ['late']
  );
  assert.match(delta.changes[0].authoritativeReplacement.sourceId, /^browser-repair-/);
  assert.equal((await restarted.read(datasetId)).version, prior.version);

  const scopedPull = afterCursor =>
    scout.pullChanges({
      datasetId,
      deviceId,
      afterCursor,
      eventKeys: ['unrelated'],
    });
  const empty = await scopedPull(prior.cursor);
  assert.deepEqual(empty.changes, []);
  assert.equal(empty.scannedThrough, delta.nextCursor);
  await scout.pushDocuments({
    datasetId,
    deviceId,
    documents: [
      {
        documentType: 'scout-profile',
        documentId: 'test scout',
        tombstone: false,
        payload: {
          scout: {
            name: 'Test Scout',
            stakes: 0,
            stakesFromPredictions: 0,
            totalPredictions: 0,
            correctPredictions: 0,
            currentStreak: 0,
            longestStreak: 0,
            detailedCommentsCount: 0,
            createdAt: 1,
            lastUpdated: 1,
          },
          predictions: [],
          achievements: [],
        },
      },
    ],
  });
  await push('other-event');
  const global = await scopedPull(empty.scannedThrough);
  assert.deepEqual(
    global.changes.map(row => row.documentType),
    ['scout-profile']
  );
  assert.equal(global.scannedThrough, global.nextCursor + 1);
  console.log('Owner-only incremental restore, stale push and scoped profiles passed.');

  const beforeRace = makeBackup(await restarted.capture(datasetId));
  await owner.ownerAccess.client.cleanupCanonicalDocuments({
    datasetId,
    deviceId: 'team-owner',
    targets: [{ documentType: 'match-scouting-entry', documentId: 'late' }],
  });
  const pendingRepair = await prepareRestore(
    restarted,
    captured.dataset,
    beforeRace,
    captured.dataset.displayName
  );
  await push('during-repair');
  await pendingRepair.commit('saved');
  const reconciled = await restarted.read(datasetId);
  assert.notEqual(reconciled.version, prior.version);
  for (const id of ['late', 'during-repair']) {
    assert.ok(reconciled.documents.some(row => row.documentId === id && !row.tombstone));
  }
  console.log('A submission during repair survived full reconciliation.');

  // Two devices both see the same head. The second device has to retry
  // against the first one's new cursor without overwriting its history.
  const peer = createFirebaseScoutRemoteSyncClient({ ...config, appName: 'peer' });
  const identity = { datasetId, deviceId: 'peer' };
  await peer.joinDataset({
    ...identity,
    deviceDisplayName: 'Peer',
    credentialId: invite.credentialId,
    credentialSecret: invite.secret,
  });
  const start = reconciled.cursor;
  await pull(start);
  await peer.pullChanges({ ...identity, afterCursor: start });
  const firstAppend = await push('first-writer');
  assert.equal(firstAppend.appendedAfterCursor, start);
  const peerEntry = {
    documentId: 'second-writer',
    documentType: 'match-scouting-entry',
    scopeKey: '2026miket',
    tombstone: false,
    payload: matchScoutingPayload('second-writer', { timestamp: 500, comments: 'Keep this' }),
  };
  const secondAppend = await peer.pushDocuments({ ...identity, documents: [peerEntry] });
  assert.equal(secondAppend.appendedAfterCursor, start + 1);
  const sharedHistory = await pull(start);
  assert.deepEqual(
    sharedHistory.changes.map(row => row.documentId),
    ['first-writer', 'second-writer']
  );
  // Even with an up-to-date cursor, an existing record cannot be replaced
  // by revision one. The regular reconciliation keeps the newer content.
  const replay = await push('second-writer');
  assert.equal(replay.committed[0].revision, 2);
  assert.equal(replay.committed[0].payload.comments, 'Keep this');
  assert.equal((await pull(start + 2)).changes.length, 1);
  console.log('Concurrent append and stale match replay passed.');

  const clean = documentId =>
    owner.ownerAccess.client.cleanupCanonicalDocuments({
      datasetId,
      deviceId: 'team-owner',
      targets: [{ documentType: 'match-scouting-entry', documentId }],
    });
  const current = async id =>
    (await restarted.read(datasetId)).documents.find(row => row.documentId === id);

  await test('an upload retry after cleanup leaves the deletion and cursor intact', async () => {
    const id = 'retry-after-cleanup';
    const original = await push(id);
    await pull(original.cursor);
    const removed = await clean(id);
    assert.equal((await current(id)).tombstone, true);
    await push(id);
    assert.equal((await current(id)).tombstone, true);
    assert.equal((await restarted.read(datasetId)).cursor, removed.cursor);
  });

  await test('a mixed batch keeps cleanup and publishes only the unrelated match', async () => {
    const id = 'batch-after-cleanup';
    await push(id);
    await pull(0);
    const removed = await clean(id);
    const result = await push(id, 'other-batch-match');
    assert.deepEqual(
      result.committed.map(row => row.documentId),
      ['other-batch-match']
    );
    assert.deepEqual(
      result.blockedByCleanup.map(row => row.documentId),
      [id]
    );
    assert.equal(result.cursor, removed.cursor + 1);
    assert.equal((await current(id)).tombstone, true);

    const rescout = {
      ...peerEntry,
      documentId: id,
      payload: matchScoutingPayload(id, { comments: 'Fresh match' }),
      rescoutAfterRevision: removed.cleanedDocuments[0].revision,
    };
    const send = () => scout.pushDocuments({ datasetId, deviceId, documents: [rescout] });
    // A restored space has its own Rules path. A raw write must not undo the deletion there.
    const { version, cursor: liveCursor } = await restarted.read(datasetId);
    assert.ok(version, 'this check needs a restored space');
    const firestore = getFirestore(getApp('scout'));
    const base = ['datasets', datasetId, 'versions', version];
    const rawReplacement = evidence =>
      runTransaction(firestore, async transaction => {
        const reference = doc(firestore, ...base, 'documents', 'match-scouting-entry_' + id);
        const deleted = (await transaction.get(reference)).data();
        const cursor = liveCursor + 1;
        const document = {
          ...deleted,
          revision: deleted.revision + 1,
          updatedAt: Date.now(),
          updatedByDeviceId: deviceId,
          tombstone: false,
          payload: rescout.payload,
          lastChangeCursor: cursor,
        };
        transaction.set(reference, document);
        transaction.set(doc(firestore, ...base, 'document_changes', String(cursor)), {
          datasetId,
          cursor,
          documentId: id,
          documentType: document.documentType,
          revision: document.revision,
          changedAt: document.updatedAt,
          operation: 'upsert',
          ...evidence,
          document,
        });
        transaction.set(
          doc(firestore, 'datasets', datasetId, 'metadata', 'cursor'),
          { currentCursor: cursor },
          { merge: true }
        );
      });
    for (const evidence of [{}, { rescoutAfterRevision: rescout.rescoutAfterRevision - 1 }])
      await assert.rejects(() => rawReplacement(evidence), { code: 'permission-denied' });
    assert.equal((await current(id)).tombstone, true);
    await pull(removed.cursor - 1);
    const accepted = await send();
    assert.equal((await current(id)).payload.comments, 'Fresh match');
    assert.equal((await send()).cursor, accepted.cursor, 'a lost response cannot publish twice');
    const edited = await scout.pushDocuments({
      datasetId,
      deviceId,
      documents: [{ ...rescout, payload: { ...rescout.payload, ignoreForStats: true } }],
    });
    assert.equal(edited.cursor, accepted.cursor + 1, 'the same scout can edit after a lost response');
    assert.equal((await current(id)).payload.ignoreForStats, true);
    await pull(accepted.cursor);
    const again = await clean(id);
    assert.equal(
      (await send()).cursor,
      again.cursor,
      'the earlier rescout cannot undo another cleanup'
    );
    assert.equal((await current(id)).tombstone, true);
  });

  await test('activation respects cleanup of a report created during restore', async () => {
    const backup = makeBackup(await restarted.capture(datasetId));
    const pending = await prepareRestore(
      restarted,
      captured.dataset,
      backup,
      captured.dataset.displayName
    );
    const id = 'removed-during-restore';
    await push(id, 'kept-during-restore');
    await clean(id);
    assert.equal((await current(id)).tombstone, true);
    await pending.commit('saved');
    assert.equal((await current(id)).tombstone, true);
    assert.equal((await current('kept-during-restore')).tombstone, false);
    assert.ok(!(await reviews.list(datasetId)).some(row => row.proposed.documentId === id));
  });

  await test('robot photos survive a backup, a restore and a copy into a new space', async () => {
    const space = await owner.operator.createDataset({
      displayName: 'Photo space', operatorDeviceId,
    });
    const credential = await owner.operator.createJoinCredential({
      datasetId: space.datasetId, operatorDeviceId,
    });
    const phone = createFirebaseScoutRemoteSyncClient({ ...config, appName: 'photo-scout' });
    const device = { datasetId: space.datasetId, deviceId: 'photo-device' };
    await phone.joinDataset({
      ...device,
      deviceDisplayName: 'Photographer',
      credentialId: credential.credentialId,
      credentialSecret: credential.secret,
    });
    const data = 'data:image/jpeg;base64,' + 'A'.repeat(1000);
    const photoId = createHash('sha256').update(data).digest('hex');
    await phone.uploadPitPhoto({ ...device, photoId, scopeKey: '2026miket', teamNumber: 3314, data });
    const target = { documentType: 'pit-scouting-entry', documentId: '2026miket:3314' };
    await phone.pushDocuments({
      ...device,
      documents: [{
        ...target,
        scopeKey: '2026miket',
        tombstone: false,
        payload: {
          id: target.documentId, teamNumber: 3314, eventKey: '2026miket', scoutName: 'Alex',
          timestamp: 1, gameData: {}, robotPhotoId: photoId,
        },
      }],
    });
    const file = parseBackup(serializeBackup(makeBackup(await restarted.capture(space.datasetId))));
    assert.deepEqual(file.photos, [{ photoId, scopeKey: '2026miket', teamNumber: 3314, data }]);

    // An unsent edit to a deleted report must reach review, even if nothing was ever restored.
    const pitEdit = notes => ({
      ...target, scopeKey: '2026miket', submissionId: crypto.randomUUID(),
      payload: { ...file.snapshot.documents[0].payload, notes },
    });
    const matchId = '2026miket::qm1::3314::red';
    const match = {
      documentType: 'match-scouting-entry', documentId: matchId, scopeKey: '2026miket',
      payload: matchScoutingPayload(matchId),
    };
    await phone.pushDocuments({ ...device, documents: [{ ...match, tombstone: false }] });
    await owner.ownerAccess.client.cleanupCanonicalDocuments({
      datasetId: space.datasetId, deviceId: 'team-owner',
      targets: [{ documentType: match.documentType, documentId: matchId }],
    });
    await phone.submitRestoreEdit(space.datasetId, device.deviceId, {
      ...match, submissionId: crypto.randomUUID(),
    });

    // Lose the report and its photo, then restore both from the file.
    await owner.ownerAccess.client.cleanupCanonicalDocuments({
      datasetId: space.datasetId, deviceId: 'team-owner', targets: [target],
    });
    const ownerDb = getFirestore(getApp('owner'));
    const photosIn = id => collection(ownerDb, 'datasets', id, 'pit_photos');
    await deleteDoc(doc(photosIn(space.datasetId), photoId));
    assert.equal(await phone.downloadPitPhoto({ ...device, photoId }), undefined);
    const restore = await prepareRestore(restarted, space, file, 'Photo space');
    assert.deepEqual(restore.safety.photos, []);
    await restore.commit('saved');
    assert.equal(await phone.downloadPitPhoto({ ...device, photoId }), data);
    const { documents } = await restarted.read(space.datasetId);
    assert.equal(
      documents.find(row => row.documentId === target.documentId).payload.robotPhotoId, photoId
    );

    await phone.submitRestoreEdit(space.datasetId, device.deviceId, pitEdit('made offline'));
    const waiting = await restarted.reviews.list(space.datasetId);
    const review = waiting.find(row => row.proposed.payload.notes === 'made offline');
    assert.ok(review && !review.invalid);
    await restarted.reviews.decide(review, 'accept');
    const reviewed = (await restarted.read(space.datasetId)).documents;
    assert.equal(
      reviewed.find(row => row.documentId === target.documentId).payload.notes, 'made offline'
    );

    const copy = await restarted.createFromBackup(file, operatorDeviceId);
    assert.notEqual(copy.datasetId, space.datasetId);
    assert.deepEqual((await getDocs(photosIn(copy.datasetId))).docs.map(row => row.id), [photoId]);

    // Discarding an unfinished copy leaves no photos behind.
    const interrupted = new restarted.constructor(ownerDb);
    interrupted.reviews.stage = async () => {
      throw new Error('Interrupted copy');
    };
    await assert.rejects(interrupted.createFromBackup(file, operatorDeviceId), /Interrupted copy/);
    const [pending] = await restarted.pendingImports();
    assert.equal((await getDocs(photosIn(pending.datasetId))).size, 1);
    const leftovers = photosIn(pending.datasetId);
    await restarted.discardImport(pending.datasetId);
    await assert.rejects(getDocs(leftovers), /permission/i, 'the discarded space is gone');
  });
  await test('a Scout profile retry cannot recreate a cleaned profile or its rewards', async () => {
    await pull(0);
    const profile = await current('test scout');
    const target = { documentId: profile.documentId, documentType: profile.documentType };
    const removed = await owner.ownerAccess.client.cleanupCanonicalDocuments({
      datasetId,
      deviceId: 'team-owner',
      targets: [target],
    });
    const result = await scout.pushDocuments({
      datasetId,
      deviceId,
      documents: [{ ...target, tombstone: false, payload: profile.payload }],
    });
    assert.equal(result.cursor, removed.cursor);
    assert.deepEqual(result.committed, []);
    assert.equal(result.blockedByCleanup[0].tombstone, true);
    assert.equal((await current('test scout')).tombstone, true);
  });
} finally {
  await Promise.all(getApps().map(deleteApp));
  await vite.close();
}
