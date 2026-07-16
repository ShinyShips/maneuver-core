import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

const repoRoot = process.cwd();
const workDir = path.join(repoRoot, `tmp-local-scouting-change-ingress-contract-${process.pid}`);
const entryPath = path.join(workDir, 'local-scouting-change-ingress-contract.ts');

const directMutationPattern =
  /\b(?:db\.)?scoutingData\.(?:put|bulkPut|add|bulkAdd|update|delete|bulkDelete|clear|modify)\s*\(/;
const databaseAdapterPath = 'src/core/db/database.ts';
for (const relativePath of await listTypeScriptFiles(path.join(repoRoot, 'src'))) {
  if (relativePath === databaseAdapterPath) continue;
  const source = await readFile(path.join(repoRoot, relativePath), 'utf8');
  assert.doesNotMatch(
    source,
    directMutationPattern,
    `${relativePath} must route accepted local changes through the canonical ingress`
  );
}

await rm(workDir, { force: true, recursive: true });
await mkdir(workDir, { recursive: true });
await writeFile(
  entryPath,
  `
import assert from 'node:assert/strict';
import { MemoryStorage } from '@/../scripts/remote-sync-test-browser-env.mjs';
import {
  createScoutingEntryChangeIngress,
  type ScoutingEntryChange,
  type ScoutingEntryChangeStore,
} from '@/core/db/scoutingEntryChangeIngress';
import {
  createCanonicalDocumentQueue,
  type CanonicalDocumentQueue,
  type MatchScoutingQueueItem,
} from '@/core/sync/canonicalDocumentQueue';
import {
  createScoutingEntrySyncDocumentCandidate,
  createScoutingEntryTombstoneDocumentCandidate,
} from '@/core/sync/scoutingEntryDocuments';
import { createInMemoryRemoteSyncAdapter } from '@/core/sync/testing';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';

type Entry = ScoutingEntryBase<Record<string, unknown>>;

class MemoryScoutingEntryStore implements ScoutingEntryChangeStore {
  readonly entries = new Map<string, Entry>();

  async load(documentIds: readonly string[]): Promise<Array<Entry | undefined>> {
    return documentIds.map(documentId => {
      const entry = this.entries.get(documentId);
      return entry ? structuredClone(entry) : undefined;
    });
  }

  async commit(changes: readonly ScoutingEntryChange[]): Promise<void> {
    for (const change of changes) {
      if (change.operation === 'upsert') {
        this.entries.set(change.entry.id, structuredClone(change.entry));
      } else {
        this.entries.delete(change.documentId);
      }
    }
  }

  snapshot(): Entry[] {
    return [...this.entries.values()]
      .map(entry => structuredClone(entry))
      .sort((left, right) => left.id.localeCompare(right.id));
  }
}

const sourceDeviceId = 'source-tablet';
const replicaDeviceId = 'replica-tablet';
const adapter = createInMemoryRemoteSyncAdapter();
const dataset = await adapter.createDataset({
  displayName: 'Mechanical Mustangs 2026',
  operatorDeviceId: 'operator-device',
  teamNumber: 3314,
  season: 2026,
});
const datasetId = dataset.datasetId;
const credential = await adapter.createJoinCredential({
  datasetId,
  operatorDeviceId: 'operator-device',
});
const artifact = {
  protocolVersion: 1 as const,
  backend: 'firebase' as const,
  datasetId,
  datasetName: dataset.displayName,
  credentialId: credential.credentialId,
  credentialSecret: credential.secret,
  firebase: { projectId: 'local-ingress-contract' },
  recommendedDefaults: { queueMode: 'local-first' as const },
};
await adapter.joinDataset({ artifact, deviceId: sourceDeviceId, deviceDisplayName: 'Source tablet' });
await adapter.joinDataset({ artifact, deviceId: replicaDeviceId, deviceDisplayName: 'Replica tablet' });
const sourceStorage = new MemoryStorage();
const replicaStorage = new MemoryStorage();
const sourceQueue = createCanonicalDocumentQueue({ storage: sourceStorage, now: monotonicClock() });
const replicaQueue = createCanonicalDocumentQueue({ storage: replicaStorage, now: monotonicClock() });
const sourceStore = new MemoryScoutingEntryStore();
const replicaStore = new MemoryScoutingEntryStore();
const sourceIngress = createIngress(sourceStore, sourceQueue, sourceDeviceId);
const replicaIngress = createIngress(replicaStore, replicaQueue, replicaDeviceId);

const normalSave = entry('normal-save', 1, 3314, { score: 10 }, 100);
await sourceIngress.commitLocal([{ operation: 'upsert', entry: normalSave }]);
assert.deepEqual(
  sourceQueue.list().map(item => ({ deviceId: item.deviceId, operation: item.operation })),
  [{ deviceId: sourceDeviceId, operation: 'upsert' }],
  'normal local saves enqueue device-scoped Remote sync work'
);

const imported = entry('imported-entry', 2, 67, { score: 20 }, 200);
await sourceIngress.commitLocal([{ operation: 'upsert', entry: imported }]);
assert.equal(
  sourceQueue.list().find(item => item.documentId === imported.id)?.operation,
  'upsert',
  'accepted JSON, QR, or peer imports enqueue through the same local-change seam'
);

const correctedImport = { ...imported, gameData: { score: 24 }, isCorrected: true, timestamp: 300 };
await sourceIngress.commitLocal([
  { operation: 'delete', documentId: imported.id },
  { operation: 'upsert', entry: correctedImport },
]);
const correctedQueueItem = sourceQueue
  .list()
  .find(item => item.documentId === correctedImport.id) as MatchScoutingQueueItem | undefined;
assert.equal(correctedQueueItem?.operation, 'upsert');
assert.deepEqual(
  correctedQueueItem?.document.payload.gameData,
  { score: 24 },
  'accepted conflict resolution replaces the queued Canonical document with the resolved value'
);

const oldIdentity = entry('legacy-id', 3, 254, { score: 30 }, 400);
await sourceIngress.commitLocal([{ operation: 'upsert', entry: oldIdentity }]);
const replacementIdentity = { ...oldIdentity, id: 'canonical-id', gameData: { score: 31 }, timestamp: 500 };
await sourceIngress.commitLocal([
  { operation: 'delete', documentId: oldIdentity.id },
  { operation: 'upsert', entry: replacementIdentity },
]);
assert.deepEqual(
  sourceQueue
    .list()
    .filter(item => item.documentId === oldIdentity.id || item.documentId === replacementIdentity.id)
    .map(item => ({ documentId: item.documentId, operation: item.operation })),
  [
    { documentId: oldIdentity.id, operation: 'tombstone' },
    { documentId: replacementIdentity.id, operation: 'upsert' },
  ],
  'identity-changing conflict resolution queues a tombstone and the replacement upsert'
);

const projectionFailureQueue = createCanonicalDocumentQueue({
  storage: new MemoryStorage(),
  now: monotonicClock(),
});
const projectionFailureIngress = createScoutingEntryChangeIngress({
  store: new MemoryScoutingEntryStore(),
  projection: {
    async applyUpserts() {
      throw new Error('derived projection failed');
    },
    async applyDeletes() {},
  },
  outbox: createOutbox(projectionFailureQueue, sourceDeviceId),
});
await assert.rejects(
  projectionFailureIngress.commitLocal([
    { operation: 'upsert', entry: entry('projection-failure', 4, 27, { score: 40 }, 600) },
  ]),
  /derived projection failed/
);
assert.equal(
  projectionFailureQueue.list().length,
  1,
  'a derived-projection failure cannot strand an accepted persisted change outside the outbox'
);

// Recreate the queue over the same durable storage to model an offline app reconnect/reload.
const reconnectedSourceQueue = createCanonicalDocumentQueue({
  storage: sourceStorage,
  now: monotonicClock(1_000),
});
assert.equal(
  reconnectedSourceQueue.list({ datasetId, deviceId: sourceDeviceId }).length,
  4,
  'offline local-change work survives until reconnect replay'
);

await replayQueue(reconnectedSourceQueue, adapter, sourceDeviceId);
await pullIntoReplica(adapter, replicaIngress, replicaDeviceId, 0);
assert.deepEqual(replicaStore.snapshot(), sourceStore.snapshot(), 'reconnect replay converges the replica');
assert.equal(replicaQueue.list().length, 0, 'applying remote upserts never requeues them');

await sourceIngress.commitLocal([{ operation: 'delete', documentId: normalSave.id }]);
const deleteItem = sourceQueue.list().find(item => item.documentId === normalSave.id);
assert.equal(deleteItem?.operation, 'tombstone', 'accepted local deletes enqueue tombstones');
const cursorBeforeDelete = (await adapter.pullChanges({
  datasetId,
  deviceId: replicaDeviceId,
  afterCursor: 0,
  pageSize: 100,
})).nextCursor;
await replayQueue(sourceQueue, adapter, sourceDeviceId);
await pullIntoReplica(adapter, replicaIngress, replicaDeviceId, cursorBeforeDelete);
assert.deepEqual(replicaStore.snapshot(), sourceStore.snapshot(), 'tombstone replay converges deletion');
assert.equal(replicaQueue.list().length, 0, 'applying remote tombstones never requeues them');

function createIngress(
  store: MemoryScoutingEntryStore,
  queue: CanonicalDocumentQueue,
  deviceId: string
) {
  return createScoutingEntryChangeIngress({
    store,
    projection: {
      async applyUpserts() {},
      async applyDeletes() {},
    },
    outbox: createOutbox(queue, deviceId),
  });
}

function createOutbox(queue: CanonicalDocumentQueue, deviceId: string) {
  return {
    enqueueUpsert(entry: Entry) {
      queue.enqueue({
        datasetId,
        deviceId,
        documentId: entry.id,
        documentType: 'match-scouting-entry' as const,
        operation: 'upsert' as const,
        document: createScoutingEntrySyncDocumentCandidate(entry),
      });
    },
    enqueueTombstone(entry: Entry) {
      queue.enqueue({
        datasetId,
        deviceId,
        documentId: entry.id,
        documentType: 'match-scouting-entry' as const,
        operation: 'tombstone' as const,
        document: createScoutingEntryTombstoneDocumentCandidate(entry),
      });
    },
  };
}

async function replayQueue(
  queue: CanonicalDocumentQueue,
  adapter: ReturnType<typeof createInMemoryRemoteSyncAdapter>,
  deviceId: string
): Promise<void> {
  const items = queue.list({ datasetId, deviceId, documentType: 'match-scouting-entry' }) as MatchScoutingQueueItem[];
  await adapter.pushDocuments({
    datasetId,
    deviceId,
    documents: items.map(item => item.document),
  });
  queue.acknowledge(items.map(item => item.id));
}

async function pullIntoReplica(
  adapter: ReturnType<typeof createInMemoryRemoteSyncAdapter>,
  ingress: ReturnType<typeof createIngress>,
  deviceId: string,
  afterCursor: number
): Promise<void> {
  const result = await adapter.pullChanges<Entry>({ datasetId, deviceId, afterCursor, pageSize: 100 });
  for (const change of result.changes) {
    const document = change.document;
    await ingress.applyRemote([
      document.tombstone
        ? { operation: 'delete', documentId: document.documentId }
        : { operation: 'upsert', entry: document.payload },
    ]);
  }
}

function entry(
  id: string,
  matchNumber: number,
  teamNumber: number,
  gameData: Record<string, unknown>,
  timestamp: number
): Entry {
  return {
    id,
    eventKey: '2026miket',
    matchKey: '2026miket_qm' + matchNumber,
    matchNumber,
    teamNumber,
    allianceColor: 'red',
    scoutName: 'Scout A',
    gameData,
    timestamp,
  };
}

function monotonicClock(start = 0): () => number {
  let value = start;
  return () => ++value;
}
`,
  'utf8'
);

const server = await createServer({
  appType: 'custom',
  configFile: false,
  logLevel: 'error',
  root: repoRoot,
  resolve: { alias: { '@': path.join(repoRoot, 'src') } },
  server: { hmr: false, middlewareMode: true },
});

try {
  await server.ssrLoadModule(`/${toVitePath(path.relative(repoRoot, entryPath))}`);
  console.log('Local scouting change ingress contract passed.');
} finally {
  await server.close();
  await rm(workDir, { force: true, recursive: true });
}

function toVitePath(filePath) {
  return filePath.split(path.sep).join('/');
}

async function listTypeScriptFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listTypeScriptFiles(absolutePath)));
    } else if (/\.tsx?$/.test(entry.name)) {
      files.push(toVitePath(path.relative(repoRoot, absolutePath)));
    }
  }
  return files;
}
