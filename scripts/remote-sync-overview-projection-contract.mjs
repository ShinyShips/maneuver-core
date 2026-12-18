import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';

const vite = await createServer({
  appType: 'custom',
  configFile: false,
  logLevel: 'error',
  root: process.cwd(),
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true },
});

try {
  const { projectJoinedDatasetOverview } = await vite.ssrLoadModule(
    '/src/core/sync/datasetOverview.ts'
  );
  const checkedAt = 10_000;
  const input = {
    dataset: {
      datasetId: 'overview-contract',
      displayName: 'Overview contract',
      createdAt: 100,
      createdByDeviceId: 'operator',
    },
    documentCount: 7,
    currentCursor: 42,
    devices: [
      {
        datasetId: 'overview-contract',
        deviceId: 'zulu',
        displayName: 'Shared name',
        joinedAt: 3,
      },
      {
        datasetId: 'overview-contract',
        deviceId: 'revoked-at-epoch',
        displayName: 'Revoked',
        joinedAt: 0,
        revokedAt: 0,
      },
      {
        datasetId: 'overview-contract',
        deviceId: 'alpha',
        displayName: 'Shared name',
        joinedAt: 2,
      },
    ],
    cleanupCapabilities: [
      { deviceId: 'zulu', expiresAt: checkedAt + 1 },
      { deviceId: 'alpha', expiresAt: checkedAt },
      { deviceId: 'revoked-at-epoch' },
      { deviceId: 'not-joined' },
    ],
    changes: [
      { cursor: 41, changedAt: 9_900 },
      { cursor: 42, changedAt: 9_500 },
      { cursor: 3, changedAt: 9_999 },
    ],
    sharedCleanupEvents: Array.from({ length: 12 }, (_, index) => ({
      datasetId: 'overview-contract',
      eventId: `cleanup-${String(index).padStart(2, '0')}`,
      eventType: 'cleanup',
      actorDeviceId: 'operator',
      actorDisplayName: 'Operator',
      occurredAt: 1_000 + (index % 3),
      targets: [],
    }))
      .reverse()
      .concat({
        datasetId: 'other-dataset',
        eventId: 'foreign-cleanup',
        eventType: 'cleanup',
        actorDeviceId: 'operator',
        actorDisplayName: 'Operator',
        occurredAt: 99_999,
        targets: [],
      }),
    sharedDeviceRevocationEvents: [
      {
        datasetId: 'overview-contract',
        eventId: 'revocation-older',
        eventType: 'device-revocation',
        actorDeviceId: 'operator',
        actorDisplayName: 'Operator',
        occurredAt: 7_000,
        targetDeviceId: 'revoked-at-epoch',
        targetDeviceDisplayName: 'Revoked',
      },
      {
        datasetId: 'other-dataset',
        eventId: 'foreign-revocation',
        eventType: 'device-revocation',
        actorDeviceId: 'operator',
        actorDisplayName: 'Operator',
        occurredAt: 99_999,
        targetDeviceId: 'other-device',
        targetDeviceDisplayName: 'Other device',
      },
      {
        datasetId: 'overview-contract',
        eventId: 'revocation-newer',
        eventType: 'device-revocation',
        actorDeviceId: 'operator',
        actorDisplayName: 'Operator',
        occurredAt: 8_000,
        targetDeviceId: 'another-device',
        targetDeviceDisplayName: 'Another device',
      },
    ],
    sharedRestoreEvents: [
      {
        eventId: 'restore-b',
        actorDeviceId: 'operator',
        actorDisplayName: 'Operator',
        occurredAt: 6_000,
        snapshotId: 'snapshot-b',
        snapshotLabel: 'B',
      },
      {
        eventId: 'restore-a',
        actorDeviceId: 'operator',
        actorDisplayName: 'Operator',
        occurredAt: 6_000,
        snapshotId: 'snapshot-a',
        snapshotLabel: 'A',
      },
    ],
    checkedAt,
  };
  const inputBeforeProjection = structuredClone(input);

  const overview = projectJoinedDatasetOverview(input);

  assert.equal(overview.datasetId, 'overview-contract');
  assert.deepEqual(overview.summary, {
    documentCount: 7,
    joinedDeviceCount: 2,
    currentCursor: 42,
    createdAt: 100,
    lastChangedAt: 9_500,
  });
  assert.deepEqual(overview.joinedDevices, [
    { deviceId: 'alpha', displayName: 'Shared name' },
    { deviceId: 'zulu', displayName: 'Shared name' },
  ]);
  assert.deepEqual(overview.cleanupCapableDevices, [
    { deviceId: 'zulu', displayName: 'Shared name' },
  ]);
  assert.deepEqual(
    overview.recentCleanupEvents.map(event => event.eventId),
    [
      'cleanup-02',
      'cleanup-05',
      'cleanup-08',
      'cleanup-11',
      'cleanup-01',
      'cleanup-04',
      'cleanup-07',
      'cleanup-10',
      'cleanup-00',
      'cleanup-03',
    ],
    'audit events are dataset-scoped, deterministically ordered, and limited to the ten most recent'
  );
  assert.deepEqual(
    overview.recentDeviceRevocationEvents.map(event => event.eventId),
    ['revocation-newer', 'revocation-older'],
    'foreign audit events are excluded before recency is calculated'
  );
  assert.deepEqual(
    overview.recentRestoreEvents.map(event => event.eventId),
    ['restore-a', 'restore-b'],
    'equal-time events use a stable event-id tie break independent of storage order'
  );
  assert.equal(overview.checkedAt, checkedAt);
  assert.deepEqual(input, inputBeforeProjection, 'the overview projection is pure');

  for (const adapterPath of [
    '../src/core/sync/testing/inMemoryRemoteSyncAdapter.ts',
    '../src/core/sync/firebase/firebaseRemoteSyncAdapter.ts',
  ]) {
    const source = await readFile(new URL(adapterPath, import.meta.url), 'utf8');
    assert.match(
      source,
      /projectJoinedDatasetOverview\s*\(/,
      `${adapterPath} delegates audit visibility policy to the shared projection`
    );
    assert.doesNotMatch(
      source,
      /select(?:CleanupCapableDevices|RecentCleanupEvents|RecentDeviceRevocationEvents|RecentRestoreEvents)/,
      `${adapterPath} must not reintroduce adapter-specific overview filtering or recency policy`
    );
  }

  console.log('Joined-dataset overview projection contract passed.');
} finally {
  await vite.close();
}
