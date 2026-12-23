import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { deleteApp, getApps } from 'firebase/app';
import { matchScoutingPayload } from './remote-sync-document-fixtures.mjs';

const projectId = 'demo-recovery-workload';
assert.equal(process.env.GCLOUD_PROJECT, projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:18083');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:19096');
const config = {
  firebase: { projectId, appId: 'competition', apiKey: 'local-dev-api-key' },
  authEmulator: { host: '127.0.0.1', port: 19096 },
  firestoreEmulator: { host: '127.0.0.1', port: 18083 },
};
const localPorts = [
  '@/core/db/database',
  './remoteSyncConnection',
  './canonicalDocumentQueue',
  './remoteSyncCursor',
  './remoteSyncDocumentStatus',
  './remoteSyncClientFactory',
  './remoteSyncRevocation',
  './rejoinRecoveryPreparation',
  './scoutProfileSyncPort',
  './browserRestoreEdits',
];
const replicaPath = '/scripts/browser-workload-replica.mjs';
const meterPath = '/scripts/browser-firestore-meter.mjs';
const vite = await createServer({
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  resolve: { alias: { '@': process.cwd().replaceAll('\\', '/') + '/src' } },
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
  plugins: [
    {
      name: 'competition-ports',
      enforce: 'pre',
      transform(code, id) {
        if (id.includes('/src/core/sync/firebase/'))
          return code.replaceAll("'firebase/firestore'", "'" + meterPath + "'");
        if (id.endsWith('/remoteSyncEngine.ts')) {
          for (const name of localPorts)
            code = code.replaceAll("'" + name + "'", "'" + replicaPath + "'");
          return code;
        }
      },
    },
  ],
});
try {
  await runWorkload();
} finally {
  await Promise.all(getApps().map(deleteApp));
  await vite.close();
}

async function runWorkload() {
  const load = name => vite.ssrLoadModule('/src/core/sync/' + name + '.ts');
  const { measure, report } = await vite.ssrLoadModule(meterPath);
  const { withReplica } = await vite.ssrLoadModule(replicaPath);
  const { syncScoutingEntries } = await load('remoteSyncEngine');
  const { createFirebaseUtilitiesBackend } = await load('firebase/firebaseUtilitiesBackend');
  const { createFirebaseScoutRemoteSyncClient } = await load('firebase/firebaseRemoteSyncAdapter');
  const { makeBackup, serializeBackup, parseBackup } = await load('browserBackup');
  const { prepareRestore } = await load('browserRestore');
  const smoke = process.argv.includes('--smoke');
  const sizes = { '--district': 550, '--championship': 1000 };
  const modes = [...Object.keys(sizes), '--season'].filter(flag => process.argv.includes(flag));
  assert.ok(modes.length <= 1, 'Run one workload at a time');
  const season = modes[0] === '--season';
  assert.ok(!season || !process.argv.includes('--offline'), 'Offline retries use the day workload');
  const { DEFAULT_POLL_INTERVAL_MS } = await load('remoteSyncRuntime');
  const pollMinutes = DEFAULT_POLL_INTERVAL_MS / 60_000;
  const ticks = smoke ? 2 : (8 * 60) / pollMinutes;
  assert.ok(Number.isInteger(ticks) && ticks > 0, 'Polls must span the full competition day');
  const changes = smoke ? 6 : (sizes[modes[0]] ?? 600);
  measure('setup');
  const owner = createFirebaseUtilitiesBackend({ ...config, appName: 'console' });
  await owner.createEmulatorOperator('operator@example.test', 'local-password');
  const operatorDeviceId = 'console';
  const dataset = await owner.operator.createDataset({
    displayName: 'Competition',
    teamNumber: 6328,
    season: 2026,
    operatorDeviceId,
  });
  const { datasetId } = dataset;
  const invite = await owner.operator.createJoinCredential({
    datasetId,
    operatorDeviceId,
    ownerInvite: {},
  });
  const scouts = await Promise.all(
    Array.from({ length: season ? 2 : 10 }, async (_, index) => {
      const deviceId = 'client-' + index;
      const client = createFirebaseScoutRemoteSyncClient({ ...config, appName: deviceId });
      await client.joinDataset({
        datasetId,
        deviceId,
        deviceDisplayName: deviceId,
        credentialId: invite.credentialId,
        credentialSecret: invite.secret,
      });
      return {
        client,
        connection: { datasetId, deviceId, eventSyncScope: { mode: 'all', eventKeys: [] } },
        cursor: 0,
        queue: [],
        records: new Map(),
      };
    })
  );
  const sync = scout => withReplica(scout, () => syncScoutingEntries(scout.client));
  async function syncAll(phase) {
    measure(phase);
    await Promise.all(scouts.map(sync));
  }
  assert.equal(report().setup.deletes, scouts.length, 'Meter must observe proof deletions');
  await syncAll('startup');
  assert.equal(
    report().startup.gets,
    2 * scouts.length,
    'One membership and protected cursor read per scout'
  );
  if (season) {
    return runSeason({
      owner,
      dataset,
      scouts,
      sync,
      measure,
      report,
      makeBackup,
      serializeBackup,
      parseBackup,
      prepareRestore,
      smoke,
    });
  }
  console.log('Ten authenticated scouts ready.');
  let submitted = 0;
  function enqueue(scout) {
    const matchNumber = Math.floor(submitted / 6) + 1;
    const documentId = 'report-' + submitted++;
    scout.queue.push({
      id: documentId,
      documentId,
      documentType: 'match-scouting-entry',
      document: {
        documentId,
        documentType: 'match-scouting-entry',
        scopeKey: '2026miket',
        tombstone: false,
        payload: matchScoutingPayload(documentId, {
          matchNumber,
          matchKey: 'qm' + matchNumber,
          scoutName: scout.connection.deviceId,
          gameData: { score: submitted % 30 },
        }),
      },
    });
  }
  for (let tick = 1; tick <= ticks; tick++) {
    measure('uploads');
    while (submitted < Math.floor((tick * changes) / ticks)) {
      const scout = scouts[submitted % 10];
      enqueue(scout);
      assert.equal((await sync(scout)).pushedCount, 1);
    }
    await syncAll('polls');
    if ((tick * pollMinutes) % 60 === 0 || tick === ticks)
      console.log(
        'Minute',
        tick * pollMinutes,
        'reports',
        submitted,
        'SDK reads',
        report().total.gets + report().total.rows
      );
  }
  assert.equal(report().uploads.writes, changes * 3);
  assert.equal(report().uploads.gets, changes * 3, 'One pull and one device check per new report');
  assert.ok(
    scouts.every(s => s.cursor === changes && s.queue.length === 0 && s.records.size === changes)
  );
  measure('permissions');
  await owner.ownerAccess.set(datasetId, 'client-0', true);
  assert.equal((await owner.ownerAccess.list(datasetId)).size, 1);
  await Promise.all(scouts.map(s => s.client.getJoinedDatasetOverview(s.connection)));
  measure('backup');
  const json = serializeBackup(makeBackup(await owner.versions.capture(datasetId)));
  const file = parseBackup(json);
  assert.equal(file.counts.matches, changes);
  measure('cleanup');
  await owner.ownerAccess.client.cleanupCanonicalDocuments({
    datasetId,
    deviceId: 'team-owner',
    targets: [{ documentType: 'match-scouting-entry', documentId: 'report-0' }],
  });
  await syncAll('cleanupSync');
  assert.ok(scouts.every(s => s.records.size === changes - 1));
  measure('safety');
  const session = await prepareRestore(owner.versions, dataset, file, dataset.displayName);
  const safety = serializeBackup(session.safety);
  assert.equal(parseBackup(safety).counts.deleted, 1);
  measure('restore');
  await session.commit('saved');
  assert.equal(report().restore.writes, 4);
  assert.equal(report().restore.gets, 2);
  await syncAll('reconnect');
  assert.equal(report().reconnect.rows, scouts.length);
  const expected = new Map(file.snapshot.documents.map(d => [d.documentId, d.payload]));
  for (const scout of scouts) {
    assert.deepEqual(scout.records, expected);
    assert.equal(scout.cursor, changes + 2);
  }
  const usage = report();
  console.table(usage);
  console.log(
    JSON.stringify({
      smoke,
      pollMinutes,
      ticks,
      changes,
      backupBytes: Buffer.byteLength(json),
      safetyBytes: Buffer.byteLength(safety),
      usage,
    })
  );
  if (process.argv.includes('--offline')) {
    measure('offline');
    const scout = scouts[0];
    for (let i = 0; i < 9; i++) enqueue(scout);
    const client = scout.client;
    const disconnected = async () => {
      throw new Error('Disconnected');
    };
    scout.client = { pullChanges: disconnected, pushDocuments: disconnected };
    await assert.rejects(sync(scout), /Disconnected/);
    assert.equal(scout.queue.length, 9);
    const calls = [];
    scout.client = {
      ...client,
      pullChanges: input => client.pullChanges(input),
      pushDocuments(input) {
        calls.push(input.documents.length);
        if (calls.length === 2) return disconnected();
        return client.pushDocuments(input);
      },
    };
    await assert.rejects(sync(scout), /Disconnected/);
    assert.deepEqual(calls, [4, 4]);
    assert.equal(scout.queue.length, 5);
    assert.equal(scout.queue[0].id, 'report-' + (changes + 4));
    assert.equal((await sync(scout)).pushedCount, 5);
    assert.deepEqual(calls, [4, 4, 4, 1]);
    assert.equal(report().offline.writes, 21);
    scout.client = client;
    await syncAll('catchup');
    for (const replica of scouts) {
      assert.equal(replica.queue.length, 0);
      assert.equal(replica.records.size, changes + 9);
      assert.equal(replica.cursor, changes + 11);
      assert.deepEqual(replica.records, scout.records);
    }
    console.log('Nine offline reports converged on ten replicas in three commits.');
    // A space that has never switched versions can still have a repaired report.
    await client.submitRestoreEdit(datasetId, scout.connection.deviceId, {
      documentType: 'match-scouting-entry',
      documentId: 'report-0',
      scopeKey: '2026miket',
      payload: matchScoutingPayload('report-0', { comments: 'Offline correction' }),
      submissionId: crypto.randomUUID(),
    });
    const [edit] = await owner.versions.reviews.list(datasetId);
    assert.equal(edit.version, null);
    await owner.versions.reviews.decide(edit, 'accept');
    assert.equal((await owner.versions.reviews.list(datasetId)).length, 0);
  }
}

// Compare both scopes against the same ten-event history. The seed is a bulk
// fixture, so its cost is separate from a day of individual submissions.
async function runSeason({
  owner,
  dataset,
  scouts,
  sync,
  measure,
  report,
  makeBackup,
  serializeBackup,
  parseBackup,
  prepareRestore,
  smoke,
}) {
  const { datasetId } = dataset;
  const [all, selected] = scouts;
  const championship = '2026champ';
  selected.connection.eventSyncScope = { mode: 'selected', eventKeys: [championship] };
  const districtSize = smoke ? 6 : 500;
  const championshipSize = districtSize * 2;
  const count = districtSize * 9 + championshipSize;
  function fixture(index, perDistrict = districtSize) {
    const event = Math.floor(index / perDistrict);
    const scopeKey = event >= 9 ? championship : '2026district' + event;
    const offset = index - Math.min(event, 9) * perDistrict;
    const documentId = 'season-' + index;
    const matchNumber = Math.floor(offset / 6) + 1;
    return {
      datasetId,
      documentId,
      documentType: 'match-scouting-entry',
      scopeKey,
      revision: 1,
      updatedByDeviceId: 'client-' + (index % 10),
      updatedAt: 100,
      tombstone: false,
      payload: matchScoutingPayload(documentId, {
        eventKey: scopeKey,
        matchNumber,
        matchKey: 'qm' + matchNumber,
        teamNumber: 1000 + (offset % 6),
        allianceColor: offset % 6 < 3 ? 'red' : 'blue',
        scoutName: 'Scout ' + (index % 10),
        gameData: { score: index % 30 },
      }),
    };
  }
  const rows = Array.from({ length: count }, (_, i) => fixture(i));
  const expected = new Map(rows.map(d => [d.documentId, d.payload]));
  const scoped = new Map([...expected].filter(([, p]) => p.eventKey === championship));
  const versions = owner.versions;
  async function seed(documents) {
    const snapshot = await versions.read(datasetId);
    const attempt = await versions.stage(
      snapshot,
      'browser-season-fixture',
      'Season fixture',
      documents
    );
    assert.equal(await versions.activate(attempt), 'activated');
  }
  async function compare(phase, cursor) {
    for (const [scout, records, label] of [
      [all, expected, 'All'],
      [selected, scoped, 'Selected'],
    ]) {
      const name = phase + label;
      measure(name);
      await sync(scout);
      assert.equal(scout.cursor, cursor);
      assert.deepEqual(scout.records, records);
      console.log(name, records.size, 'retained', report()[name].rows, 'rows returned');
    }
  }
  measure('seed');
  await seed(rows);
  console.log('Seeded', count, 'season reports');
  await compare('initial', count);
  assert.ok(report().initialAll.rows <= count + Math.ceil(count / 100));
  assert.ok(report().initialSelected.rows <= scoped.size + Math.ceil(scoped.size / 100));
  measure('backup');
  const json = serializeBackup(makeBackup(await versions.capture(datasetId)));
  const file = parseBackup(json);
  assert.equal(file.events.length, 10);
  assert.equal(file.counts.matches, count);
  const documentId = rows.at(-1).documentId;
  measure('cleanup');
  await owner.ownerAccess.client.cleanupCanonicalDocuments({
    datasetId,
    deviceId: 'team-owner',
    targets: [{ documentType: 'match-scouting-entry', documentId }],
  });
  expected.delete(documentId);
  scoped.delete(documentId);
  await compare('incremental', count + 1);
  measure('safety');
  const session = await prepareRestore(versions, dataset, file, dataset.displayName);
  const safety = serializeBackup(session.safety);
  assert.equal(parseBackup(safety).counts.deleted, 1);
  measure('restore');
  await session.commit('saved');
  expected.set(documentId, rows.at(-1).payload);
  scoped.set(documentId, rows.at(-1).payload);
  assert.equal(report().restore.writes, 4);
  await compare('reconnect', count + 2);
  assert.equal(report().reconnectAll.rows, 1);
  assert.equal(report().reconnectSelected.rows, 1);
  measure('idle');
  for (const scout of scouts) assert.equal((await sync(scout)).pulledCount, 0);
  assert.equal(report().idle.rows, 0);
  console.log('Season backup and safety bytes', Buffer.byteLength(json), Buffer.byteLength(safety));
  if (!smoke) {
    // A separate synthetic storage ceiling. Count all seed costs separately.
    measure('stressSeed');
    const expanded = Array.from({ length: 10000 }, (_, i) => fixture(i, 1000));
    await seed(expanded);
    measure('stressBackup');
    const stress = serializeBackup(makeBackup(await versions.capture(datasetId)));
    const parsed = parseBackup(stress);
    assert.equal(parsed.counts.matches, expanded.length);
    const actual = new Map(parsed.snapshot.documents.map(d => [d.documentId, d.payload]));
    assert.deepEqual(actual, new Map(expanded.map(d => [d.documentId, d.payload])));
    console.log('Stress backup bytes', Buffer.byteLength(stress));
  }
  console.table(report());
}
