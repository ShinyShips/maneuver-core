import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';

const typesSource = await readFile(new URL('../src/core/sync/types.ts', import.meta.url), 'utf8');
const firebaseIndexSource = await readFile(
  new URL('../src/core/sync/firebase/index.ts', import.meta.url),
  'utf8'
);

for (const capability of [
  'DatasetAdmissionClient',
  'JoinedDatasetClient',
  'CleanupDeviceClient',
  'ScoutRemoteSyncClient',
  'DatasetOperatorClient',
  'ServerLocalRecoveryClient',
]) {
  assert.match(
    typesSource,
    new RegExp(`export interface ${capability}\\b`),
    `the Official sync protocol exports the ${capability} capability`
  );
}

assert.doesNotMatch(
  typesSource,
  /export interface RemoteSync(?:Client|Admin)?Adapter\b/,
  'one broad interface must not promise scout, operator, and Server-local capabilities together'
);
assert.doesNotMatch(
  firebaseIndexSource,
  /createFirebaseRemoteSync(?:ServerLocal)?Adapter/,
  'the Firebase module must not export the old all-capabilities factories'
);

const vite = await createServer({
  appType: 'custom',
  configFile: false,
  logLevel: 'error',
  root: process.cwd(),
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true },
});

try {
  const {
    createFirebaseDatasetOperatorClient,
    createFirebaseScoutRemoteSyncClient,
    createFirebaseServerLocalRecoveryClient,
  } = await vite.ssrLoadModule('/src/core/sync/firebase/firebaseRemoteSyncAdapter.ts');

  const config = {
    firebase: {
      projectId: `remote-sync-capability-contract-${process.pid}`,
      apiKey: 'local-contract-api-key',
      appId: `remote-sync-capability-contract-${process.pid}`,
    },
  };
  const scout = createFirebaseScoutRemoteSyncClient(config);
  const operator = createFirebaseDatasetOperatorClient(config);
  const recovery = createFirebaseServerLocalRecoveryClient(config, {
    snapshotStore: {
      async stage() { throw new Error('Capability-only contract cannot archive snapshots.'); },
      async complete() {},
      async listPending() { return []; },
      async list() { return []; },
      async get() {
        return undefined;
      },
    },
  });

  assert.deepEqual(
    Object.keys(scout).sort(),
    [
      'cleanupCanonicalDocuments',
      'deprovisionCleanupAuthority',
      'getDatasetHealth',
      'getJoinedDatasetOverview',
      'getSubmittedRejoinRecoveryBatch',
      'joinDataset',
      'listRejoinRecoveryBatches',
      'previewRejoinRecoveryBatch',
      'provisionCleanupAuthority',
      'pullChanges',
      'pushDocuments',
      'reconsiderRejectedRejoinEntries',
      'reviewRejoinRecoveryBatch',
      'revokeJoinedDevice',
      'submitRejoinRecoveryBatch',
      'submitRestoreEdit',
    ],
    'the Firebase scout factory exposes only admission, joined-dataset, and cleanup-device capabilities'
  );
  assert.equal('reviews' in scout || 'captureBackup' in scout, false,
    'submitting a preserved edit does not grant review or backup authority');
  assert.deepEqual(
    Object.keys(operator).sort(),
    [
      'createCleanupCredential',
      'createDataset',
      'createJoinCredential',
      'getDatasetHealth',
      'recordDatasetEvent',
      'rotateJoinCredential',
    ],
    'the Firebase operator factory exposes only dataset lifecycle capabilities'
  );
  assert.deepEqual(
    Object.keys(recovery).sort(),
    [
      'cleanupCanonicalDocumentsServerLocal',
      'createPortableDatasetSnapshotServerLocal',
      'getDatasetHealth',
      'getPortableDatasetSnapshotServerLocal',
      'listPortableDatasetSnapshotsServerLocal',
      'listRejoinRecoveryBatchesServerLocal',
      'previewRejoinRecoveryBatchServerLocal',
      'reconsiderRejectedRejoinEntriesServerLocal',
      'resetDatasetForRejoinServerLocal',
      'restorePortableDatasetSnapshotServerLocal',
      'reviewRejoinRecoveryBatchServerLocal',
      'revokeJoinedDeviceServerLocal',
    ],
    'the Firebase recovery factory exposes only Server-local recovery capabilities'
  );

  assert.equal(
    Object.keys(scout).some(key => key.endsWith('ServerLocal')),
    false,
    'a scout client never receives Server-local recovery authority'
  );
  assert.equal(
    'restorePortableDatasetSnapshotServerLocal' in operator,
    false,
    'an operator browser client never receives Server-local restore authority'
  );
  assert.equal(
    'joinDataset' in recovery,
    false,
    'a Server-local recovery client does not impersonate a joined scout device'
  );

  console.log('Remote sync capability contract passed.');
} finally {
  await vite.close();
}
