import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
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
  const { loadSkippedScoutProfiles } = await load('skippedScoutProfiles');
  const { canonicalDocumentQueue, enqueueScoutingEntryUpsert } = await load('canonicalDocumentQueue');
  const { configureScoutProfileSyncPort } = await load('scoutProfileSyncPort');
  const { createInMemoryScoutProfileSyncPort } = await load('testing/inMemoryScoutProfileSyncPort');
  const {
    db,
    saveScoutingEntry,
    updateScoutingEntryIgnoreForStats,
    updateScoutingEntryWithCorrection,
  } = await vite.ssrLoadModule('/src/core/db/database.ts');
  database = db;
  const { configureStrategySnapshotBuilder } = await vite.ssrLoadModule('/src/core/lib/strategySnapshotCache.ts');
  configureStrategySnapshotBuilder(() => ({}));
  let scenarioNumber = 0;

  function scenario(changes, eventSyncScope) {
    const datasetId = `poisoned-history-${++scenarioNumber}`;
    saveRemoteSyncConnection({
      ...createRemoteSyncConnection({
        datasetId, datasetName: datasetId, credentialId: 'join', credentialSecret: 'secret',
        supportedBackend: createFirebaseBackendConnection({ firebase: { projectId: 'poisoned-history' } }),
      }, { deviceDisplayName: 'Reader' }), deviceId: 'reader',
      ...(eventSyncScope ? { eventSyncScope } : {}),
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

  // Only broken profiles are skipped. A broken report still stops sync.
  const brokenReport = (cursor, id = 'broken report') =>
    change(cursor, 'match-scouting-entry', id, { ...matchScoutingPayload(id), gameData: null });
  const brokenReportError = /match gameData must be an object/;

  function change(cursor, documentType, documentId, payload, tombstone = false) {
    return { cursor, documentType, documentId, operation: tombstone ? 'delete' : 'upsert',
      document: { documentType, documentId, payload, tombstone, revision: cursor,
        updatedAt: cursor, updatedByDeviceId: 'writer',
        ...(documentType === 'match-scouting-entry' ? { scopeKey: '2026miket' } : {}) } };
  }

  const ordinary = scenario([
    change(1, 'match-scouting-entry', 'first', matchScoutingPayload('first')),
    change(2, 'match-scouting-entry', 'second', matchScoutingPayload('second')),
  ]);
  const ordinaryResult = await syncScoutingEntries(ordinary.adapter);
  assert.equal(ordinaryResult.cursor, 2);
  assert.equal(ordinaryResult.pulledCount, 2);
  assert.deepEqual(ordinary.requests, [0], 'one pull suffices for a read-only validated page');
  const idleResult = await syncScoutingEntries(ordinary.adapter);
  assert.equal(idleResult.cursor, 2);
  assert.equal(idleResult.pulledCount, 0);
  assert.deepEqual(ordinary.requests, [0, 2], 'the next idle poll checks once from the saved cursor');
  assert.equal(await db.scoutingData.count(), 2);
  await db.scoutingData.clear();

  const scoped = scenario([], { mode: 'selected', eventKeys: ['2026miket'] });
  scoped.adapter.pullChanges = async input => {
    assert.deepEqual(input.eventKeys, ['2026miket']);
    assert.equal(input.afterCursor, 0);
    return { changes: [], hasMore: false, scannedThrough: 517 };
  };
  assert.equal((await syncScoutingEntries(scoped.adapter)).cursor, 517);
  assert.equal(loadSyncCursor(scoped.datasetId), 517);
  scoped.adapter.pullChanges = async () => ({ changes: [], hasMore: false, scannedThrough: 1 });
  await assert.rejects(syncScoutingEntries(scoped.adapter), /Invalid remote sync boundary/);
  assert.equal(loadSyncCursor(scoped.datasetId), 517);

  for (const mode of ['adjacent', 'concurrent', 'unconfirmed']) {
    const history = [];
    const writer = scenario(history);
    const local = matchScoutingPayload('local');
    enqueueScoutingEntryUpsert(local);
    writer.adapter.pushDocuments = async () => {
      if (mode === 'concurrent') {
        history.push(change(1, 'match-scouting-entry', 'peer', matchScoutingPayload('peer')));
      }
      const before = history.length;
      const own = change(before + 1, 'match-scouting-entry', 'local', local);
      own.document.datasetId = writer.datasetId;
      own.document.updatedByDeviceId = 'reader';
      history.push(own);
      return {
        committed: [own.document],
        cursor: own.cursor,
        ...(mode === 'unconfirmed' ? {} : { appendedAfterCursor: before }),
      };
    };
    const result = await syncScoutingEntries(writer.adapter);
    assert.equal(result.cursor, history.length);
    assert.equal(loadSyncCursor(writer.datasetId), history.length);
    assert.deepEqual(writer.requests, mode === 'adjacent' ? [0] : [0, 0], mode);
    assert.equal(await db.scoutingData.count(), history.length, mode);
    await db.scoutingData.clear();
  }

  const rollback = scenario([{
    ...change(1, 'match-scouting-entry', 'edited', matchScoutingPayload('edited')),
    authoritativeReplacement: {kind:'restore',sourceId:'browser-test'}
  }]);
  enqueueScoutingEntryUpsert(matchScoutingPayload('edited', {comments:'offline correction'}));
  const submissions = [];
  rollback.adapter.submitRestoreEdit = async (dataset, device, proposal) => {
    submissions.push(proposal);
    if (submissions.length === 1) throw new Error('Lost response');
  };
  await assert.rejects(syncScoutingEntries(rollback.adapter), /Lost response/);
  await syncScoutingEntries(rollback.adapter);
  assert.equal(submissions.length, 2);
  assert.equal(submissions[0].submissionId, submissions[1].submissionId);
  assert.equal(submissions[1].payload.comments, 'offline correction');
  const {loadPreservedEdits} = await load('browserRestoreEdits');
  const edits = loadPreservedEdits(rollback.datasetId,'reader');
  assert.equal(edits[0].local.comments,'offline correction');
  assert.equal(edits[0].restored.id,'edited');
  assert.deepEqual(loadPreservedEdits(rollback.datasetId,'other'),[]);
  await db.scoutingData.clear();

  const filler = Array.from({ length: 100 }, (_, index) =>
    change(index + 2, 'match-scouting-entry', `filler-${index}`, matchScoutingPayload(`filler-${index}`)));
  const reopen = () => {
    const reopened = new MemoryStorage();
    reopened.values = new Map(window.localStorage.values);
    installBrowserTestEnvironment(reopened);
  };
  for (const split of [false, true]) {
    await test(
      'offline correction before cleanup and repair ' + (split ? 'across pages' : 'on one page'),
      async t => {
        t.after(() => db.scoutingData.clear());
        const id = split ? 'split-repair' : 'one-page-repair';
        const original = matchScoutingPayload(id);
        const corrected = {
          ...original,
          isCorrected: true,
          correctionCount: 1,
          comments: 'Offline',
        };
        const history = [change(1, 'match-scouting-entry', id, original)];
        const { adapter, datasetId } = scenario(history);
        await syncScoutingEntries(adapter);
        await saveScoutingEntry(corrected);
        // Reopen from the persisted queue without retaining a JS reference to the edit.
        reopen();
        if (split) history.push(...filler.slice(0, 99));
        history.push(change(history.length + 1, 'match-scouting-entry', id, null, true));
        history.push({
          ...change(history.length + 1, 'match-scouting-entry', id, original),
          authoritativeReplacement: { kind: 'restore', sourceId: 'browser-repair-test' },
        });
        const reviews = new Map();
        let lost = true;
        adapter.submitRestoreEdit = async (_, device, proposal) => {
          reviews.set(proposal.submissionId, proposal.payload);
          if (lost) {
            lost = false;
            throw new Error('Review response lost');
          }
        };
        await assert.rejects(syncScoutingEntries(adapter), /Review response lost/);
        assert.equal(loadSyncCursor(datasetId), 1);
        await syncScoutingEntries(adapter);
        await syncScoutingEntries(adapter);
        assert.equal(loadSyncCursor(datasetId), history.length);
        assert.deepEqual(await db.scoutingData.get(id), original);
        assert.deepEqual([...reviews.values()], [corrected]);
        assert.deepEqual(canonicalDocumentQueue.list({ datasetId }), []);
        assert.equal(loadPreservedEdits(datasetId, 'reader')[0].restored.id, id);
      }
    );
  }
  const { submitMatchData } = await vite.ssrLoadModule('/src/core/lib/submitMatch.ts');
  for (const kind of ['retry', 'correction', 'rescout', 'requeued', 'legacy']) {
    await test('cleanup, reload and pull with ' + kind + ' data', async t => {
      t.after(() => db.scoutingData.clear());
      const id = '2026miket::qm1::3314::red';
      const original = matchScoutingPayload(id);
      const history = [change(1, 'match-scouting-entry', id, original)];
      const { adapter, datasetId } = scenario(history);
      const proposals = [];
      adapter.submitRestoreEdit = async (_, device, edit) => proposals.push(edit);
      await syncScoutingEntries(adapter);
      history.push(change(2, 'match-scouting-entry', id, null, true));
      if (kind === 'rescout' || kind === 'requeued') await syncScoutingEntries(adapter);
      if (kind === 'rescout') {
        assert.ok(
          await submitMatchData({
            inputs: {
              eventKey: '2026miket',
              matchNumber: '1',
              matchType: 'qm',
              selectTeam: '3314',
              alliance: 'red',
              scoutName: 'Reader',
              startPosition: [true],
            },
            noShow: true,
          })
        );
      } else if (kind === 'retry' || kind === 'requeued') {
        enqueueScoutingEntryUpsert(original);
      } else {
        await saveScoutingEntry({
          ...original,
          comments: 'Unseen edit',
          timestamp: Date.now() + 100000,
        });
        if (kind === 'legacy') {
          const { CANONICAL_DOCUMENT_QUEUE_STORAGE_KEY: key } =
            await load('canonicalDocumentQueue');
          const queue = JSON.parse(localStorage.getItem(key));
          delete queue.items[0].writeToken;
          localStorage.setItem(key, JSON.stringify(queue));
        }
      }
      reopen();
      if (kind === 'rescout') {
        // Replay the same deletion, as when widening event scope after saving.
        const { resetSyncCursor } = await load('remoteSyncCursor');
        resetSyncCursor(datasetId);
      }
      const uploads = [];
      adapter.pushDocuments = async input => {
        const [candidate] = input.documents;
        uploads.push(candidate);
        // Even a requeued copy that missed the cleanup page must be handled on commit.
        if (candidate.rescoutAfterRevision !== 2)
          return { committed: [], cursor: 2, blockedByCleanup: [history[1].document] };
        history.push(change(3, 'match-scouting-entry', id, candidate.payload));
        return { committed: [history[2].document], cursor: 3 };
      };
      await syncScoutingEntries(adapter);
      assert.equal(uploads[0]?.rescoutAfterRevision, kind === 'rescout' ? 2 : undefined);
      assert.equal(history.length, kind === 'rescout' ? 3 : 2);
      assert.equal(proposals.length, ['correction', 'legacy'].includes(kind) ? 1 : 0);
      assert.equal(canonicalDocumentQueue.list({ datasetId }).length, 0);
      const saved = await db.scoutingData.get(id);
      if (kind === 'rescout') assert.equal(saved.noShow, true);
      else assert.equal(saved, undefined);
    });
  }
  const { reconcileCanonicalDocumentCandidate } = await load('canonicalDocumentReconciliation');
  // Change an unsent rescout, then let the real commit decision handle it.
  // Only edits made on this device to the rescout itself keep its authority.
  for (const [kind, accepted] of [
    ['ignore toggle', true],
    ['correction', true],
    ['ignore toggle after a lost response', true],
    ['import', false],
    ['ignore toggle before another cleanup', false],
  ]) {
    await test('unsent rescout followed by ' + kind, async t => {
      t.after(() => db.scoutingData.clear());
      const id = '2026miket::qm1::3314::red';
      const history = [
        change(1, 'match-scouting-entry', id, matchScoutingPayload(id)),
        change(2, 'match-scouting-entry', id, null, true),
      ];
      const { adapter, datasetId } = scenario(history);
      const proposals = [];
      adapter.submitRestoreEdit = async (_, device, edit) => proposals.push(edit);
      let loseResponse = kind.endsWith('lost response');
      adapter.pushDocuments = async input => {
        const [candidate] = input.documents;
        const existing = history.at(-1).document;
        const decision = reconcileCanonicalDocumentCandidate(existing, candidate, input.deviceId);
        if (decision.status === 'blocked-by-cleanup')
          return { committed: [], blockedByCleanup: [existing], cursor: history.length };
        assert.equal(decision.status, 'commit');
        const row = change(history.length + 1, 'match-scouting-entry', id, candidate.payload);
        row.document.updatedByDeviceId = input.deviceId;
        history.push(row);
        if (loseResponse) {
          loseResponse = false;
          throw new Error('Upload response lost');
        }
        return { committed: [row.document], cursor: row.cursor };
      };
      await syncScoutingEntries(adapter);
      assert.ok(
        await submitMatchData({
          inputs: {
            eventKey: '2026miket',
            matchNumber: '1',
            matchType: 'qm',
            selectTeam: '3314',
            alliance: 'red',
            scoutName: 'Reader',
            startPosition: [true],
          },
          noShow: true,
        })
      );
      if (loseResponse)
        await assert.rejects(syncScoutingEntries(adapter), /Upload response lost/);
      const rescout = await db.scoutingData.get(id);
      if (kind === 'correction')
        await updateScoutingEntryWithCorrection(id, { ...rescout, comments: 'Fixed' }, 'typo', 'Lead');
      else if (kind === 'import')
        await saveScoutingEntry({ ...matchScoutingPayload(id), comments: 'Imported' });
      else await updateScoutingEntryIgnoreForStats(id, true);
      const edited = await db.scoutingData.get(id);
      if (kind.endsWith('another cleanup'))
        history.push(change(3, 'match-scouting-entry', id, null, true));
      reopen();
      await syncScoutingEntries(adapter);
      await syncScoutingEntries(adapter);
      const live = history.at(-1).document;
      assert.equal(live.tombstone, !accepted);
      if (accepted) assert.deepEqual(live.payload, edited);
      assert.deepEqual(await db.scoutingData.get(id), accepted ? edited : undefined);
      assert.deepEqual(proposals.map(row => row.payload), accepted ? [] : [edited]);
      assert.deepEqual(canonicalDocumentQueue.list({ datasetId }), []);
    });
  }
  await test('failed preservation leaves the queued correction and cursor recoverable', async t => {
    t.after(() => db.scoutingData.clear());
    const id = 'storage-retry';
    const local = matchScoutingPayload(id, { comments: 'Unsynced' });
    const { adapter, datasetId } = scenario([change(1, 'match-scouting-entry', id, null, true)]);
    await saveScoutingEntry(local);
    const before = canonicalDocumentQueue.list({ datasetId });
    const storage = window.localStorage;
    const save = storage.setItem.bind(storage);
    storage.setItem = (key, value) => {
      if (key.includes('.restoreEdits.')) throw new Error('No storage left');
      save(key, value);
    };
    try {
      await assert.rejects(syncScoutingEntries(adapter), /No storage left/);
      assert.equal(loadSyncCursor(datasetId), 0);
      assert.deepEqual(canonicalDocumentQueue.list({ datasetId }), before);
      assert.deepEqual(await db.scoutingData.get(id), local);
    } finally {
      storage.setItem = save;
    }
    await syncScoutingEntries(adapter);
    assert.deepEqual(
      loadPreservedEdits(datasetId, 'reader').map(row => row.local),
      [local]
    );
    assert.equal(loadSyncCursor(datasetId), 1);
    assert.equal(await db.scoutingData.get(id), undefined);
  });

  await test('cleanup cannot acknowledge a newer edit under the same queue ID', async t => {
    t.after(() => db.scoutingData.clear());
    const id = 'racing-edit';
    const { adapter, datasetId } = scenario([change(1, 'match-scouting-entry', id, null, true)]);
    const first = matchScoutingPayload(id);
    const newer = { ...first, comments: 'Still being edited' };
    await saveScoutingEntry(first);
    const onPreserve = () => enqueueScoutingEntryUpsert(newer);
    const { preservedEditsChanged } = await load('browserRestoreEdits');
    window.addEventListener(preservedEditsChanged, onPreserve);
    try {
      await assert.rejects(syncScoutingEntries(adapter), /Local work changed/);
    } finally {
      window.removeEventListener(preservedEditsChanged, onPreserve);
    }
    assert.equal(loadSyncCursor(datasetId), 0);
    assert.deepEqual(canonicalDocumentQueue.list({ datasetId })[0].document.payload, newer);
    await syncScoutingEntries(adapter);
    assert.deepEqual(
      loadPreservedEdits(datasetId, 'reader').map(row => row.local),
      [first, newer]
    );
  });

  await test('profile cleanup during upload saves the pending profile once for review', async () => {
    const live = profileChange(1, { valid: true });
    const history = [live];
    const { adapter, datasetId, port } = scenario(history);
    await syncScoutingEntries(adapter);
    const edited = structuredClone(live.document.payload);
    edited.scout.stakes = 42;
    await port.saveLocalProfile(edited);
    const proposed = [];
    adapter.submitRestoreEdit = async (_, device, edit) => proposed.push(edit.payload);
    adapter.pushDocuments = async () => {
      const deletion = change(2, 'scout-profile', live.documentId, null, true);
      history.push(deletion);
      return { committed: [], blockedByCleanup: [deletion.document], cursor: 2 };
    };
    await syncScoutingEntries(adapter);
    await syncScoutingEntries(adapter);
    assert.equal(loadSyncCursor(datasetId), 2);
    assert.equal(await port.loadProfile(live.documentId), undefined);
    assert.deepEqual(proposed, [edited]);
    assert.deepEqual(canonicalDocumentQueue.list({ datasetId }), []);
  });
  await test('a superseded profile in history cannot claim or merge the pending profile', async () => {
    const live = profileChange(1, { valid: true });
    const { adapter, datasetId, port } = scenario([
      live,
      change(2, 'scout-profile', live.documentId, null, true),
    ]);
    const local = structuredClone(live.document.payload);
    local.scout.detailedCommentsCount = 3;
    await port.saveLocalProfile(local);
    await syncScoutingEntries(adapter);
    assert.deepEqual(
      loadPreservedEdits(datasetId, 'reader').map(row => row.local),
      [local]
    );
    assert.equal(await port.loadProfile(live.documentId), undefined);
    assert.equal(loadSyncCursor(datasetId), 2);
  });
  const restoreRows = [change(1, 'match-scouting-entry', 'start', matchScoutingPayload('start')), ...filler]
    .map(row => ({ ...row, authoritativeReplacement: { kind: 'restore', sourceId: 'browser-multi' } }));
  const restored = scenario(restoreRows);
  restored.adapter.beforePull = async (input, requests) => {
    if (requests.length === 2) assert.equal(await db.scoutingData.count(), 0, 'validate all pages first');
  };
  assert.equal((await syncScoutingEntries(restored.adapter)).cursor, 101);
  assert.deepEqual(restored.requests, [0, 100, 101], 'reuse both validated pages, then check the tail');
  assert.equal(await db.scoutingData.count(), 101);
  await db.scoutingData.clear();

  const splitRestore = structuredClone(restoreRows);
  splitRestore[100].authoritativeReplacement.sourceId = 'browser-next';
  const mixed = scenario(splitRestore);
  await syncScoutingEntries(mixed.adapter);
  assert.deepEqual(mixed.requests, [0, 100, 0, 100, 101], 'a different restore source forces replay');
  await db.scoutingData.clear();

  const tooMany = scenario(Array.from({ length: 1001 }, (_, index) => ({
    ...restoreRows[0], cursor: index + 1,
  })));
  await syncScoutingEntries(tooMany.adapter);
  assert.equal(tooMany.requests.filter(cursor => cursor === 0).length, 1, 'large restores reuse validated pages');
  assert.equal(loadSyncCursor(tooMany.datasetId), 1001);
  await db.scoutingData.clear();

  const oversizedRows = structuredClone(restoreRows);
  for (const row of oversizedRows) row.document.payload.comments = '界'.repeat(4000);
  const oversized = scenario(oversizedRows);
  assert.equal((await syncScoutingEntries(oversized.adapter)).cursor, 101);
  assert.deepEqual(oversized.requests, [0, 100, 101], 'large UTF-8 restores reuse validated pages');
  await db.scoutingData.clear();

  const invalidRestore = scenario([...restoreRows, brokenReport(102)]);
  await assert.rejects(syncScoutingEntries(invalidRestore.adapter), brokenReportError);
  assert.equal(loadSyncCursor(invalidRestore.datasetId), 0);
  assert.equal(await db.scoutingData.count(), 0, 'an invalid tail prevents earlier replacements');

  const longPrefix = scenario([
    change(1, 'match-scouting-entry', 'start', matchScoutingPayload('start')),
    ...filler,
  ]);
  assert.equal((await syncScoutingEntries(longPrefix.adapter)).cursor, 101);
  assert.deepEqual(longPrefix.requests, [0, 100, 101],
    'a clean multi-page history reuses validated pages');
  assert.equal(await db.scoutingData.count(), 101);
  await db.scoutingData.clear();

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
    brokenReport(2),
    // Same ID in a different family must not clear the invalid report identity.
    profileChange(3, { valid: true, id: 'broken report' }),
  ]);
  enqueueScoutingEntryUpsert(queuedEntry);
  const beforeQueue = canonicalDocumentQueue.list({ datasetId: unresolved.datasetId });
  await assert.rejects(syncScoutingEntries(unresolved.adapter), brokenReportError);
  assert.equal(loadSyncCursor(unresolved.datasetId), 0, 'current invalid data never advances the cursor');
  assert.deepEqual(canonicalDocumentQueue.list({ datasetId: unresolved.datasetId }), beforeQueue,
    'validation finishes before even an earlier valid tombstone can consume queued work');
  assert.equal(await unresolved.port.loadProfile('broken report'), undefined);

  await test('a broken scout profile is skipped and reported without stopping sync', async () => {
    const good = profileChange(1, { valid: true });
    const history = [good, profileChange(2), ...filler.map(row => ({ ...row, cursor: row.cursor + 1 }))];
    const { adapter, datasetId, port } = scenario(history);
    await db.scoutingData.clear();
    assert.equal((await syncScoutingEntries(adapter)).cursor, 102);
    assert.equal(loadSyncCursor(datasetId), 102);
    assert.equal(await db.scoutingData.count(), 100, 'reports after it still arrive');
    assert.deepEqual(await port.loadProfile('broken scout'), good.document.payload,
      'the last good copy stays on this device');
    assert.deepEqual(loadSkippedScoutProfiles(datasetId), ['broken scout']);
    assert.deepEqual(loadSkippedScoutProfiles('another space'), []);

    await syncScoutingEntries(adapter);
    assert.deepEqual(loadSkippedScoutProfiles(datasetId), ['broken scout'],
      'the notice stays until the profile is fixed');
    history.push(profileChange(103, { tombstone: true }));
    await syncScoutingEntries(adapter);
    assert.deepEqual(loadSkippedScoutProfiles(datasetId), [], 'deleting the profile clears it');
    await db.scoutingData.clear();
  });

  await test('a scout with unsent changes replaces their own broken profile', async () => {
    const good = profileChange(1, { valid: true });
    const history = [good];
    const { adapter, datasetId, port } = scenario(history);
    await syncScoutingEntries(adapter);
    const edited = structuredClone(good.document.payload);
    edited.scout.stakes = 42;
    await port.saveLocalProfile(edited);
    history.push(profileChange(2));
    adapter.pushDocuments = async ({ documents: [candidate], deviceId }) => {
      const decision = reconcileCanonicalDocumentCandidate(history.at(-1).document, candidate, deviceId);
      assert.equal(decision.status, 'commit');
      const row = change(3, 'scout-profile', candidate.documentId, decision.documentCandidate.payload);
      history.push(row);
      return { committed: [row.document], cursor: 3 };
    };
    await syncScoutingEntries(adapter);
    assert.equal(loadSyncCursor(datasetId), 3);
    assert.equal((await port.loadProfile('broken scout')).scout.stakes, 42);
    assert.deepEqual(canonicalDocumentQueue.list({ datasetId }), []);
    assert.deepEqual(loadSkippedScoutProfiles(datasetId), []);
  });

  await test('a broken report stops sync and names the record to delete', async () => {
    const { adapter } = scenario([
      brokenReport(1),
      // Too damaged to describe, so the ID is the only way to find it.
      change(2, 'match-scouting-entry', 'unreadable', {}),
      brokenReport(3, 'since deleted'),
      change(4, 'match-scouting-entry', 'since deleted', null, true),
    ]);
    await assert.rejects(syncScoutingEntries(adapter), error => {
      assert.equal(error.name, 'BrokenTeamRecordsError');
      assert.match(error.message, brokenReportError);
      assert.deepEqual(error.records, [
        'Team 3314 · Match 1 · qm1 · red · 2026miket · Contract Scout',
        'Match report · 2026miket · ID unreadable',
      ]);
      return true;
    });
  });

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
    if (requests.length === 3) growingChanges.push(brokenReport(103, 'new poison'));
  };
  await assert.rejects(syncScoutingEntries(growing.adapter), brokenReportError);
  assert.equal(loadSyncCursor(growing.datasetId), 102,
    'second pass commits only its validated prefix; a new suffix is separately validated and blocked');
  assert.equal(await db.scoutingData.get('new poison'), undefined);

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
    await syncScoutingEntries(unresolvedNative.adapter);
    assert.equal(await unresolvedNative.port.loadProfile('broken scout'), undefined,
      `${name}: an unresolved native value is never installed`);
    assert.deepEqual(loadSkippedScoutProfiles(unresolvedNative.datasetId), ['broken scout']);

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
