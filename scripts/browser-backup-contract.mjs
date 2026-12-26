import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { matchScoutingPayload } from './remote-sync-document-fixtures.mjs';

const vite = await createServer({
  configFile: false,
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const { makeBackup, parseBackup, serializeBackup, backupFilename, backupMessage } =
    await vite.ssrLoadModule('/src/core/sync/browserBackup.ts');
  const dataset = {
    datasetId: 'space',
    displayName: 'Robotics',
    createdAt: 100,
    createdByDeviceId: 'console',
    teamNumber: 6328,
    ownerUid: 'private',
    invite: 'secret',
  };
  const base = {
    datasetId: 'space',
    revision: 1,
    updatedAt: 100,
    updatedByDeviceId: 'scout',
    tombstone: false,
  };
  const documents = [
    {
      ...base,
      documentType: 'match-scouting-entry',
      documentId: 'a',
      scopeKey: '2026miket',
      payload: matchScoutingPayload('a'),
    },
    {
      ...base,
      documentType: 'pit-scouting-entry',
      documentId: '2026other:1',
      scopeKey: '2026other',
      payload: {
        id: 'pit',
        eventKey: '2026other',
        teamNumber: 1,
        scoutName: 'Sam',
        timestamp: 1,
        gameData: {},
      },
    },
    {
      ...base,
      documentType: 'scout-profile',
      documentId: 'sam',
      payload: {
        scout: {
          name: 'Sam',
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
  ];
  const capture = {
    dataset,
    source: 'project',
    cursor: 3,
    version: null,
    documents,
    cutoff: new Date(2026, 11, 21, 14, 30).getTime(),
  };
  const backup = makeBackup(capture);
  const json = serializeBackup(backup);
  assert.doesNotMatch(json, /private|secret|ownerUid|invite/);
  assert.deepEqual(parseBackup(json).snapshot.documents, documents);
  assert.deepEqual(backup.events, ['2026miket', '2026other']);
  assert.deepEqual(backup.counts, { matches: 1, pits: 1, profiles: 1, deleted: 0 });
  assert.equal(backupFilename(backup), 'maneuver-backup-6328-2026-12-21-1430.json');
  assert.equal(
    backupFilename(
      makeBackup({ ...capture, dataset: { ...dataset, teamNumber: undefined } }),
      true
    ),
    'maneuver-safety-backup-2026-12-21-1430.json'
  );
  for (const mutate of [
    b => b.formatVersion++,
    b => b.events.pop(),
    b => b.counts.matches++,
    b => b.snapshot.documents.push(documents[0]),
    b => (b.snapshot.documents[0].datasetId = 'other'),
    b => (b.snapshot.documents[0].payload.id = 'wrong'),
    b => (b.snapshot.dataset.secret = 'secret'),
    b => (b.snapshot.documents[0].documentType = 'mystery'),
  ]) {
    const b = structuredClone(backup);
    mutate(b);
    assert.throws(() => parseBackup(JSON.stringify(b)));
  }
  assert.throws(() => parseBackup('{'));

  const photo = {
    photoId: 'f'.repeat(64), scopeKey: '2026other', teamNumber: 1,
    data: 'data:image/jpeg;base64,AAAA',
  };
  const withPhoto = structuredClone(capture);
  withPhoto.documents[1].payload.robotPhotoId = photo.photoId;
  withPhoto.photos = [photo];
  assert.deepEqual(parseBackup(serializeBackup(makeBackup(withPhoto))).photos, [photo]);
  assert.deepEqual(parseBackup(serializeBackup(makeBackup({ ...withPhoto, photos: [] }))).photos, [],
    'a photo that was not uploaded yet does not stop a backup');
  for (const photos of [
    [photo, photo],
    [{ ...photo, photoId: 'unused' }],
    [{ ...photo, data: 'data:image/svg+xml;base64,AAAA' }],
    [null],
    'photos',
  ])
    assert.throws(() => makeBackup({ ...withPhoto, photos }), /Invalid robot photos/);
  for (const payload of [{ robotPhotoId: 'nope' }, { robotPhotoId: 7 }, { robotPhoto: photo.data }]) {
    const invalid = structuredClone(capture);
    Object.assign(invalid.documents[1].payload, payload);
    assert.throws(() => makeBackup(invalid), /robotPhoto/, 'reports name a photo, never contain one');
  }
  if (process.argv.includes('--size-limit')) {
    const limit = 50 * 1024 * 1024;
    // Spread the bytes across many realistic Firestore-sized documents. Include
    // a multibyte character to catch accidental UTF-16 length comparisons.
    const large = makeBackup({
      ...capture,
      cursor: 600,
      documents: Array.from({ length: 600 }, (_, i) => {
        const documentId = 'size-' + i;
        return {
          ...documents[0],
          documentId,
          payload: matchScoutingPayload(documentId, {
            gameData: { notes: 'é' + 'x'.repeat(86800) },
          }),
        };
      }),
    });
    const remaining = limit - Buffer.byteLength(JSON.stringify(large.snapshot));
    assert.ok(remaining >= 0 && remaining < 900000);
    large.snapshot.documents[0].payload.gameData.notes += 'x'.repeat(remaining);
    const encoded = serializeBackup(large);
    assert.equal(Buffer.byteLength(JSON.stringify(large.snapshot)), limit);
    assert.equal(parseBackup(encoded).counts.matches, 600);
    // Two bytes each, so this is under the limit as characters and over it as bytes.
    assert.throws(() => parseBackup('é'.repeat(101 * 1024 * 1024)), /200 MiB/);
    large.snapshot.documents[0].payload.gameData.notes += 'x';
    assert.throws(() => serializeBackup(large), /50 MiB/);
    console.log('600 records at 52,428,800 UTF-8 bytes passed. One additional byte rejected.');
  }
  const { prepareRestore } = await vite.ssrLoadModule('/src/core/sync/browserRestore.ts');
  const row = id => ({ ...documents[0], documentId: id, payload: matchScoutingPayload(id) });
  const live = {
    ...capture,
    datasetId: 'space',
    cursor: 4,
    documents: [...documents, row('removed')],
  };
  let now = live;
  let attempts = 0;
  let staged;
  let pending;
  const store = {
    operatorId: 'owner',
    source: 'project',
    capture: async () => live,
    read: async () => now,
    readChanges: async () =>
      now.documents.filter(
        row =>
          !live.documents.some(
            previous => previous.documentId === row.documentId && previous.revision === row.revision
          )
      ),
    stage: async (source, id, label, rows, reviews) => {
      pending = reviews;
      staged = rows;
      return { datasetId: 'space', id: String(++attempts) };
    },
    activate: async () => {
      if (attempts === 1) {
        now = { ...now, cursor: 6, documents: [...now.documents, row('newer')] };
        return 'changed';
      }
      return 'activated';
    },
    abandon: async () => {},
  };
  const start = (file = backup, name = 'Robotics') => prepareRestore(store, dataset, file, name);
  await assert.rejects(() => start(backup, 'wrong'));
  await assert.rejects(() => start({ ...backup, source: 'other' }));
  const session = await start();
  assert.equal(session.safety.snapshot.cursor, 4);
  now = { ...live, cursor: 5, documents: [...live.documents, row('late')] };
  await session.commit('saved');
  assert.equal(attempts, 2);
  assert.deepEqual(
    staged.filter(d => d.tombstone).map(d => d.documentId),
    ['removed']
  );
  assert.deepEqual(
    staged
      .filter(d => ['late', 'newer'].includes(d.documentId))
      .map(d => d.documentId)
      .sort(),
    ['late', 'newer']
  );
  await assert.rejects(() => session.commit('saved'));
  const conflict = await start();
  now = {
    ...live,
    cursor: 5,
    documents: [
      {
        ...documents[0],
        revision: 2,
        payload: { ...documents[0].payload, comments: 'correction' },
      },
      ...live.documents.slice(1),
    ],
  };
  await conflict.commit('saved');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].payload.comments, 'correction');
  assert.equal(staged.find(row => row.documentId === 'a').payload.comments, undefined);
  const other = await start();
  store.operatorId = 'other';
  await assert.rejects(() => other.commit('emergency'));
  assert.equal(attempts, 3);
  store.operatorId = 'owner';
  now = live;
  const expired = await start();
  const clock = Date.now;
  try {
    Date.now = () => clock() + 11 * 60 * 1000;
    await assert.rejects(() => expired.commit('emergency'), /expired/);
  } finally {
    Date.now = clock;
  }
  let abandoned = 0;
  store.abandon = async () => {
    abandoned++;
  };
  store.activate = async () => 'changed';
  await assert.rejects(() => start().then(restore => restore.commit('saved')), /kept arriving/);
  assert.equal(abandoned, 3);
  store.activate = async attempt => {
    now = { ...live, version: attempt.id };
    throw new Error('Activation response lost');
  };
  const uncertain = await start();
  await uncertain.commit('emergency');
  await assert.rejects(() => uncertain.commit('emergency'));
  assert.equal(attempts, 7);

  // The new safety download on resume already contains X. On contention
  // the original boundary must still include both its creation and deletion.
  const { backupDigest } = await vite.ssrLoadModule('/src/core/sync/browserRestore.ts');
  const created = row('temporary');
  const deleted = { ...created, revision: 2, tombstone: true, payload: null };
  const correction = {
    ...documents[0],
    revision: 2,
    payload: { ...documents[0].payload, comments: 'Keep for review' },
  };
  const history = [created, correction, { ...correction, revision: 3 }];
  const resumedCapture = {
    ...live,
    cursor: 7,
    documents: [history[2], ...live.documents.slice(1), created],
  };
  let latest = resumedCapture;
  const boundaries = [];
  const resumed = await prepareRestore(
    {
      ...store,
      capture: async () => resumedCapture,
      read: async () => latest,
      readChanges: async (source, after) => {
        boundaries.push(after);
        return history.slice(after - live.cursor, source.cursor - live.cursor);
      },
      activate: async attempt => {
        if (latest === resumedCapture) {
          history.push(deleted);
          latest = { ...latest, cursor: 8, documents: [...latest.documents.slice(0, -1), deleted] };
          return 'changed';
        }
        latest = { ...latest, version: attempt.id };
        throw new Error('Activation response lost');
      },
    },
    dataset,
    backup,
    dataset.displayName,
    {
      id: 'unfinished',
      datasetId: 'space',
      state: 'staging',
      sourceVersion: null,
      digest: await backupDigest(backup),
      safetyCursor: live.cursor,
    }
  );
  await resumed.commit('saved');
  assert.deepEqual(boundaries, [4, 4]);
  assert.equal(staged.find(record => record.documentId === created.documentId).tombstone, true);
  assert.deepEqual(
    pending.map(record => record.payload.comments),
    ['Keep for review']
  );
  // Reject an exhausted safety capture even in emergency mode. A failed
  // stage also must never reach activation or consume another authorization.
  const quota = Object.assign(new Error('Request rejected'), { code: 'resource-exhausted' });
  assert.match(backupMessage(quota), /offline.*retry/i);
  let published = false;
  const exhausted = {
    ...store,
    capture: async () => {
      throw quota;
    },
    activate: async () => {
      published = true;
      return 'activated';
    },
    stage: async () => {
      throw quota;
    },
  };
  await assert.rejects(
    prepareRestore(exhausted, dataset, backup, 'Robotics'),
    error => error === quota
  );
  now = live;
  exhausted.capture = async () => live;
  const throttled = await prepareRestore(exhausted, dataset, backup, 'Robotics');
  await assert.rejects(throttled.commit('emergency'), error => error === quota);
  await assert.rejects(throttled.commit('saved'), /new restore/);
  assert.equal(published, false);
  console.log('Browser backup and restore contracts passed.');
} finally {
  await vite.close();
}
