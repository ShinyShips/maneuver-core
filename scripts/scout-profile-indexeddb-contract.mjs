import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'vite';

const vite = await createServer({
  appType: 'custom',
  configFile: false,
  logLevel: 'error',
  root: process.cwd(),
  resolve: { alias: { '@': path.join(process.cwd(), 'src') } },
  optimizeDeps: { noDiscovery: true },
  server: { hmr: false, middlewareMode: true },
});

let database;
try {
  const { gamificationDB } = await vite.ssrLoadModule('/src/game-template/gamification/database.ts');
  database = gamificationDB;
  const { createScoutProfileSyncAdapter } = await vite.ssrLoadModule(
    '/src/game-template/gamification/scoutProfileSyncAdapter.ts'
  );
  await database.open();
  const adapter = createScoutProfileSyncAdapter();
  const localChanges = [];
  adapter.subscribeLocalChanges(name => localChanges.push(name));

  const original = profile(' Alice ', 'old');
  const other = profile('Bob', 'other');
  await seed(original);
  await seed(other);
  // Historical case/Unicode variants must also disappear under one canonical identity.
  await seed(profile('ＡＬＩＣＥ', 'alias'));
  assert.ok(localChanges.length > 0, 'local changes actually notify the adapter subscriber');
  localChanges.length = 0;

  const replacement = profile('Alice', 'replacement');
  await adapter.applyRemoteProfile(replacement);
  assert.deepEqual(await adapter.loadProfile(' ａｌｉｃｅ '), replacement);
  assert.deepEqual(await adapter.loadProfile('Bob'), other);
  assert.equal(await database.scouts.count(), 2, 'replacement removes all normalized aliases');
  assert.equal(await database.predictions.count(), 2, 'old predictions are replaced');
  assert.equal(await database.scoutAchievements.count(), 2, 'old achievements are replaced');
  assert.deepEqual(localChanges, [], 'remote replacement never requeues local profile changes');

  const beforeFailure = await contents();
  const invalidReplacement = profile('ALICE', 'invalid');
  delete invalidReplacement.achievements[0].achievementId;
  await assert.rejects(
    adapter.applyRemoteProfile(invalidReplacement),
    /DataError|key|argument/i,
    'invalid compound achievement key fails after earlier replacement writes'
  );
  assert.deepEqual(await contents(), beforeFailure, 'all three tables roll back atomically');
  assert.deepEqual(localChanges, [], 'failed replacement also suppresses local requeue');

  const rejectRename = (_key, record) => {
    if (record.scoutName === 'Renamed Alice') throw new Error('injected rename write failure');
  };
  database.scoutAchievements.hook('creating', rejectRename);
  await assert.rejects(adapter.renameProfile('Alice', 'Renamed Alice'), /rename write failure/);
  database.scoutAchievements.hook('creating').unsubscribe(rejectRename);
  assert.deepEqual(await contents(), beforeFailure, 'failed rename retains the entire original profile');
  assert.deepEqual(localChanges, [], 'failed rename cannot requeue partially renamed data');
  await adapter.renameProfile('Alice', 'Renamed Alice');
  assert.equal(await adapter.loadProfile('Alice'), undefined);
  const renamed = await adapter.loadProfile('Renamed Alice');
  assert.equal(renamed.predictions[0].scoutName, 'Renamed Alice');
  assert.equal(renamed.achievements[0].scoutName, 'Renamed Alice');
  await adapter.renameProfile('Renamed Alice', 'Alice');
  await assert.rejects(adapter.renameProfile('Alice', ' ＢＯＢ '), /already exists/);
  assert.deepEqual(await contents(), beforeFailure, 'normalized collision preserves both profiles');

  await adapter.deleteRemoteProfile(' ＡＬＩＣＥ ');
  assert.equal(await adapter.loadProfile('alice'), undefined);
  assert.deepEqual(await contents(), {
    scouts: [other.scout],
    predictions: other.predictions,
    achievements: other.achievements,
  }, 'a tombstone deletes the entire normalized profile while preserving another Scout');
  await adapter.deleteRemoteProfile('alice');
  assert.deepEqual(localChanges, [], 'tombstone replay is idempotent and never requeues');

  await database.scouts.update('Bob', { stakes: 42 });
  assert.deepEqual(localChanges, ['Bob'], 'suppression is released after success and failure');

  const { createInMemoryScoutProfileSyncPort } = await vite.ssrLoadModule(
    '/src/core/sync/testing/inMemoryScoutProfileSyncPort.ts'
  );
  for (const [label, candidate] of [['IndexedDB', adapter], ['in-memory', createInMemoryScoutProfileSyncPort()]]) {
    const initial = profile('CAS Scout', 'initial');
    await candidate.applyRemoteProfile(initial);
    const readVersion = await candidate.loadProfile('CAS Scout');
    const localVersion = {
      ...readVersion,
      predictions: [...readVersion.predictions, { ...readVersion.predictions[0], id: 'new-local-prediction', matchNumber: 2 }],
    };
    await candidate.applyRemoteProfile(localVersion);
    const persistedLocal = await candidate.loadProfile('CAS Scout');
    assert.equal(await candidate.applyRemoteProfileIfUnchanged(profile('CAS Scout', 'remote'), readVersion),
      false, label + ': stale full-profile version cannot discard a newer prediction');
    assert.deepEqual(await candidate.loadProfile('CAS Scout'), persistedLocal);
    assert.equal(await candidate.applyRemoteProfileIfUnchanged(profile('CAS Scout', 'remote'), undefined),
      false, label + ': absent-version comparison cannot overwrite an existing profile');
    const reorderedVersion = {
      achievements: [...localVersion.achievements].reverse(),
      predictions: [...localVersion.predictions].reverse(),
      scout: Object.fromEntries(Object.entries(localVersion.scout).reverse()),
    };
    const candidateOne = profile('CAS Scout', 'winner-one');
    const candidateTwo = profile('CAS Scout', 'winner-two');
    const results = await Promise.all([
      candidate.applyRemoteProfileIfUnchanged(candidateOne, reorderedVersion),
      candidate.applyRemoteProfileIfUnchanged(candidateTwo, reorderedVersion),
    ]);
    assert.equal(results.filter(Boolean).length, 1, label + ': only one concurrent replacement wins');
    assert.deepEqual(await candidate.loadProfile('CAS Scout'), results[0] ? candidateOne : candidateTwo);
    await candidate.deleteRemoteProfile('CAS Scout');
    assert.equal(await candidate.applyRemoteProfileIfUnchanged(initial, readVersion), false,
      label + ': stale acknowledgment cannot resurrect a removed profile');
    assert.equal(await candidate.applyRemoteProfileIfUnchanged(initial, undefined), true,
      label + ': expected absence permits initial replication');
  }
  assert.deepEqual(localChanges, ['Bob'], 'conditional remote writes never requeue local changes');
  console.log('Scout profile IndexedDB contract passed.');

  async function seed(payload) {
    await database.scouts.put(payload.scout);
    await database.predictions.bulkPut(payload.predictions);
    await database.scoutAchievements.bulkPut(payload.achievements);
  }

  async function contents() {
    const [scouts, predictions, achievements] = await Promise.all([
      database.scouts.toArray(),
      database.predictions.toArray(),
      database.scoutAchievements.toArray(),
    ]);
    return { scouts, predictions, achievements };
  }
} finally {
  if (database) await database.delete();
  await vite.close();
}

function profile(name, id) {
  return {
    scout: {
      name,
      stakes: 0,
      stakesFromPredictions: 0,
      totalPredictions: 1,
      correctPredictions: 0,
      currentStreak: 0,
      longestStreak: 0,
      detailedCommentsCount: 0,
      createdAt: 1,
      lastUpdated: 2,
    },
    predictions: [{
      id: `prediction-${id}`,
      scoutName: name,
      eventKey: '2026test',
      matchNumber: 1,
      predictedWinner: 'red',
      timestamp: 2,
      verified: false,
    }],
    achievements: [{
      id: `achievement-${id}`,
      achievementId: `award-${id}`,
      scoutName: name,
      unlockedAt: 2,
    }],
  };
}
