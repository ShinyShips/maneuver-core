import assert from 'node:assert/strict';
import { MemoryStorage } from '../../remote-sync-test-browser-env.mjs';
import { syncQueueStore } from '@/core/db/database';
import { createCanonicalDocumentQueue } from '@/core/sync/canonicalDocumentQueue';
import { createInMemorySyncQueueStore } from '@/core/sync/testing/inMemorySyncQueueStore';

const storage = new MemoryStorage();
const matchCandidate = {
  documentId: '2026miket::qm1::3314::red',
  documentType: 'match-scouting-entry' as const,
  scopeKey: '2026miket',
  tombstone: false,
  payload: { id: '2026miket::qm1::3314::red', eventKey: '2026miket' },
};
storage.setItem(
  'maneuver.remoteSync.scoutingQueue',
  JSON.stringify([
    {
      id: 'legacy-upsert',
      datasetId: 'dataset-a',
      deviceId: 'device-a',
      documentId: matchCandidate.documentId,
      operation: 'upsert',
      queuedAt: 10,
      attempts: 1,
      document: matchCandidate,
    },
    {
      id: 'legacy-tombstone',
      datasetId: 'dataset-a',
      deviceId: 'device-a',
      documentId: matchCandidate.documentId,
      operation: 'tombstone',
      queuedAt: 20,
      attempts: 2,
      document: { ...matchCandidate, tombstone: true },
    },
  ])
);
storage.setItem(
  'maneuver.remoteSync.scoutProfileQueue',
  JSON.stringify([
    {
      id: 'legacy-profile',
      datasetId: 'dataset-a',
      deviceId: 'device-a',
      documentId: 'scout a',
      scoutName: 'Scout A',
      queuedAt: 15,
      attempts: 3,
    },
  ])
);
storage.setItem(
  'maneuver.remoteSync.queueHealth',
  JSON.stringify({
    state: 'offline',
    pendingWrites: 99,
    blockedReason: 'legacy',
  })
);

let now = 100;
let changeCount = 0;
let workAvailableCount = 0;
const queue = createCanonicalDocumentQueue({
  store: syncQueueStore,
  legacyStorage: () => storage,
  now: () => ++now,
  publishChange: () => {
    changeCount += 1;
  },
  publishWorkAvailable: () => {
    workAvailableCount += 1;
  },
});

assert.deepEqual(
  (await queue.list()).map(item => ({
    type: item.documentType,
    deviceId: item.deviceId,
    operation: item.operation,
    attempts: item.attempts,
  })),
  [
    { type: 'match-scouting-entry', deviceId: 'device-a', operation: 'upsert', attempts: 1 },
    { type: 'scout-profile', deviceId: 'device-a', operation: 'upsert', attempts: 3 },
  ],
  'legacy upserts migrate while obsolete ordinary-device tombstones are discarded'
);
assert.deepEqual(await queue.getHealth(), {
  state: 'offline',
  pendingWrites: 2,
  blockedReason: 'legacy',
});
assert.deepEqual(
  [...storage.values.keys()],
  [],
  'the old copies are removed once their contents are in the database'
);

await queue.enqueue({
  datasetId: 'dataset-a',
  deviceId: 'device-b',
  documentType: 'match-scouting-entry',
  documentId: matchCandidate.documentId,
  operation: 'upsert',
  document: matchCandidate,
});
await queue.enqueue({
  datasetId: 'dataset-a',
  deviceId: 'device-a',
  documentType: 'match-scouting-entry',
  documentId: matchCandidate.documentId,
  operation: 'upsert',
  document: matchCandidate,
});
assert.equal((await queue.list()).length, 3, 'dedupe includes device identity');
assert.equal(
  (await queue.list({ datasetId: 'dataset-a', documentType: 'match-scouting-entry' })).find(
    item => item.deviceId === 'device-a'
  )?.operation,
  'upsert',
  'a new intent deterministically replaces the prior intent for one Canonical document'
);

const deviceB = (await queue.list()).find(item => item.deviceId === 'device-b');
assert.ok(deviceB);
await queue.markAttempted([deviceB.id]);
assert.equal((await queue.list()).find(item => item.id === deviceB.id)?.attempts, 1);
await queue.acknowledge([deviceB.id]);
assert.equal((await queue.getHealth()).pendingWrites, 2);
const retainedDeviceBProfile = await queue.enqueue({
  datasetId: 'dataset-a',
  deviceId: 'device-b',
  documentType: 'scout-profile',
  documentId: 'scout b',
  operation: 'upsert',
  scoutName: 'Scout B',
});
await queue.discardDevice('dataset-a', 'device-a');
assert.deepEqual(
  (await queue.list()).map(item => ({ id: item.id, deviceId: item.deviceId })),
  [{ id: retainedDeviceBProfile.id, deviceId: 'device-b' }],
  'revocation discard removes every document type for only the selected device'
);
await queue.acknowledge([retainedDeviceBProfile.id]);
assert.equal((await queue.getHealth()).pendingWrites, 0);
assert.ok(changeCount >= 4, 'one lifecycle publishes coherent queue change notifications');
assert.equal(
  workAvailableCount,
  3,
  'only new intents notify the runtime that Remote sync work is available'
);

const sameTickQueue = createCanonicalDocumentQueue({
  store: createInMemorySyncQueueStore(),
  now: () => 500,
});
await sameTickQueue.enqueue({
  datasetId: 'dataset-a',
  deviceId: 'device-a',
  documentType: 'match-scouting-entry',
  documentId: matchCandidate.documentId,
  operation: 'upsert',
  document: { ...matchCandidate, payload: { ...matchCandidate.payload, marker: 'z-old' } },
});
await sameTickQueue.enqueue({
  datasetId: 'dataset-a',
  deviceId: 'device-a',
  documentType: 'match-scouting-entry',
  documentId: matchCandidate.documentId,
  operation: 'upsert',
  document: { ...matchCandidate, payload: { ...matchCandidate.payload, marker: 'a-new' } },
});
assert.equal(
  (await sameTickQueue.list())[0]?.documentType === 'match-scouting-entry'
    ? (await sameTickQueue.list())[0].document.payload.marker
    : undefined,
  'a-new',
  'the later enqueue wins even when two local writes share one clock tick'
);
const attemptedSameTickItem = (await sameTickQueue.list())[0];
assert.ok(attemptedSameTickItem);
await sameTickQueue.markAttempted([attemptedSameTickItem.id]);
await sameTickQueue.enqueue({
  datasetId: 'dataset-a',
  deviceId: 'device-a',
  documentType: 'match-scouting-entry',
  documentId: matchCandidate.documentId,
  operation: 'upsert',
  document: { ...matchCandidate, payload: { ...matchCandidate.payload, marker: 'replaced' } },
});
assert.deepEqual(
  {
    marker:
      (await sameTickQueue.list())[0]?.documentType === 'match-scouting-entry'
        ? (await sameTickQueue.list())[0].document.payload.marker
        : undefined,
    attempts: (await sameTickQueue.list())[0]?.attempts,
  },
  { marker: 'replaced', attempts: 0 },
  'a later same-tick upsert replaces attempted lifecycle state'
);
await sameTickQueue.acknowledgeUnchanged([attemptedSameTickItem]);
assert.equal(
  (await sameTickQueue.list()).length,
  1,
  'acknowledging an older same-tick write preserves newer intent'
);
const latestSameTickItem = (await sameTickQueue.list())[0];
await sameTickQueue.markAttempted([latestSameTickItem.id]);
await sameTickQueue.acknowledgeUnchanged([latestSameTickItem]);
assert.equal(
  (await sameTickQueue.list()).length,
  0,
  'attempt counters do not invalidate matching version acknowledgment'
);

const versionQueue = createCanonicalDocumentQueue({ store: syncQueueStore, now: () => 10 });
const profileIntent = {
  datasetId: 'dataset-a',
  deviceId: 'device-a',
  documentType: 'scout-profile' as const,
  documentId: 'scout a',
  scoutName: 'Scout A',
  operation: 'upsert' as const,
};
const firstVersion = await versionQueue.enqueue(profileIntent);
const reopenedQueue = createCanonicalDocumentQueue({ store: syncQueueStore, now: () => 10 });
const newVersion = await reopenedQueue.enqueue(profileIntent);
assert.notEqual(newVersion.writeToken, firstVersion.writeToken);
await reopenedQueue.acknowledgeUnchanged([firstVersion]);
assert.equal(
  (await reopenedQueue.list()).length,
  1,
  'a reopened queue preserves a newer same-tick profile write'
);
await reopenedQueue.acknowledgeUnchanged([newVersion]);
assert.equal((await reopenedQueue.list()).length, 0);

console.log('Canonical document queue contract passed.');
