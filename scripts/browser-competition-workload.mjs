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
  const load = name => vite.ssrLoadModule('/src/core/sync/' + name + '.ts');
  const { measure, report } = await vite.ssrLoadModule(meterPath);
  const { withReplica } = await vite.ssrLoadModule(replicaPath);
  const { syncScoutingEntries } = await load('remoteSyncEngine');
  const { createFirebaseUtilitiesBackend } = await load('firebase/firebaseUtilitiesBackend');
  const { createFirebaseScoutRemoteSyncClient } = await load('firebase/firebaseRemoteSyncAdapter');
  const { makeBackup, serializeBackup, parseBackup } = await load('browserBackup');
  const { prepareRestore } = await load('browserRestore');
  const smoke = process.argv.includes('--smoke');
  const { DEFAULT_POLL_INTERVAL_MS } = await load('remoteSyncRuntime');
  const pollMinutes = DEFAULT_POLL_INTERVAL_MS / 60_000;
  const ticks = smoke ? 2 : (8 * 60) / pollMinutes;
  assert.ok(Number.isInteger(ticks) && ticks > 0, 'Polls must span the full competition day');
  const changes = smoke ? 6 : 600;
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
    Array.from({ length: 10 }, async (_, index) => {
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
  assert.equal(report().setup.deletes, 10, 'Meter must observe proof deletions');
  await syncAll('startup');
  assert.equal(report().startup.gets, 20, 'One membership and protected cursor read per scout');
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
  assert.equal(report().uploads.gets, changes * 6, 'One pull and one transaction per submission');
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
  await syncAll('reconnect');
  const expected = new Map(file.snapshot.documents.map(d => [d.documentId, d.payload]));
  for (const scout of scouts) {
    assert.deepEqual(scout.records, expected);
    assert.equal(scout.cursor, changes * 2 + 1);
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
      assert.equal(replica.cursor, changes * 2 + 10);
      assert.deepEqual(replica.records, scout.records);
    }
    console.log('Nine offline reports converged on ten replicas in three commits.');
  }
} finally {
  await Promise.all(getApps().map(deleteApp));
  await vite.close();
}
