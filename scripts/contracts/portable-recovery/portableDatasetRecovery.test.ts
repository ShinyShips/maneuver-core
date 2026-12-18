import {
  ServerLocalRestoreFailedError,
  type PortableDatasetRecoveryStore,
  type PortableDatasetRecoveryCurrent,
  type PortableDatasetSnapshotPublication,
  type PortableDatasetRestorePublication,
} from '@/core/sync/portableDatasetRecoveryProtocol';
import type {
  PortableDatasetSnapshot,
  PortableDatasetSnapshotSummary,
  RestorePortableDatasetSnapshotServerLocalInput,
} from '@/core/sync/types';
import type { InMemoryPortableDatasetRecoveryState } from '@/core/sync/testing/inMemoryPortableDatasetRecoveryStore';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchScoutingPayload } from '../../remote-sync-document-fixtures.mjs';
import {
  OfficialSyncProtocol,
  type OfficialSyncProtocolRuntime,
} from '@/core/sync/officialSyncProtocol';
import { InMemoryPortableDatasetRecoveryStore } from '@/core/sync/testing/inMemoryPortableDatasetRecoveryStore';
import {
  MAX_PORTABLE_DATASET_SNAPSHOT_BYTES,
  assertPortableDatasetSnapshotJsonSize,
  assertPortableDatasetSnapshotSize,
  decodePortableDatasetSnapshot,
  getPortableDatasetSnapshotJsonByteLength,
  summarizePortableDatasetSnapshot,
} from '@/core/sync/portableDatasetSnapshot';

await test('enforces UTF-8 snapshot size limits before archiving and rejects unknown fields', async () => {
  const boundarySnapshot = {
    protocolVersion: 1 as const,
    snapshotId: 'size-boundary-snapshot',
    snapshotLabel: 'Size boundary',
    createdAt: 1,
    createdBy: {
      actorDeviceId: 'portable-recovery-operator',
      actorDisplayName: 'Portable recovery operator',
    },
    dataset: datasetFixture('size-boundary-contract'),
    cursor: 1,
    documents: [
      {
        ...documentFixture('size-boundary-contract', 'size-boundary-document'),
        payload: { ...matchScoutingPayload('size-boundary-document'), padding: '' },
      },
    ],
  };
  const boundaryDocument = boundarySnapshot.documents[0];
  assert.ok(boundaryDocument);
  const emptySnapshotBytes = Buffer.byteLength(JSON.stringify(boundarySnapshot), 'utf8');
  boundaryDocument.payload.padding = 'x'.repeat(
    MAX_PORTABLE_DATASET_SNAPSHOT_BYTES - emptySnapshotBytes
  );
  assert.equal(
    getPortableDatasetSnapshotJsonByteLength(boundarySnapshot),
    MAX_PORTABLE_DATASET_SNAPSHOT_BYTES,
    'the portable snapshot contract measures the exact UTF-8 JSON boundary'
  );
  assert.doesNotThrow(() => assertPortableDatasetSnapshotSize(boundarySnapshot));

  boundaryDocument.payload.padding += 'é';
  assert.throws(
    () => assertPortableDatasetSnapshotSize(boundarySnapshot),
    /50 MiB or smaller/,
    'one multibyte value beyond the exact boundary is rejected'
  );

  let archiveCount = 0;
  const oversizedProtocol = createProtocol({
    runtime: {
      now: () => 1,
      randomId: () => 'oversized-publication-id',
    },
    portableDatasetRecoveryStore: {
      async withSession(_intent, datasetId, execute) {
        return execute({
          current: {
            kind: 'present',
            dataset: datasetFixture(datasetId),
            cursor: 1,
            documents: boundarySnapshot.documents,
          },
          async archiveSnapshot() {
            archiveCount += 1;
          },
          async publishRestore() {
            throw new Error('Oversized snapshot creation cannot publish a restore.');
          },
        });
      },
      async readSnapshot() {
        return undefined;
      },
      async listSnapshots() {
        return [];
      },
    },
  });
  await assert.rejects(
    () =>
      oversizedProtocol.createPortableDatasetSnapshotServerLocal({
        datasetId: 'size-boundary-contract',
        actorDeviceId: 'portable-recovery-operator',
        actorDisplayName: 'Portable recovery operator',
        snapshotLabel: 'Oversized publication',
      }),
    /50 MiB or smaller/
  );
  assert.equal(archiveCount, 0, 'oversized snapshots fail before archive or Backup event writes');

  boundaryDocument.payload.padding = '';
  assert.throws(
    () => decodePortableDatasetSnapshot({ ...boundarySnapshot, unexpectedField: true }),
    /snapshot contract/,
    'portable snapshot decoding rejects unknown protocol fields'
  );

  const exactMultibyteBoundary = 'é'.repeat(MAX_PORTABLE_DATASET_SNAPSHOT_BYTES / 2);
  assert.doesNotThrow(() => assertPortableDatasetSnapshotJsonSize(exactMultibyteBoundary));
  assert.throws(
    () => assertPortableDatasetSnapshotJsonSize(`${exactMultibyteBoundary}x`),
    /50 MiB or smaller/,
    'the raw import ceiling is measured in UTF-8 bytes rather than JavaScript characters'
  );
});

await test('creates sorted snapshots with audit events and validates persisted identities', async () => {
  const publications: PortableDatasetSnapshotPublication[] = [];
  let snapshotToRead: PortableDatasetSnapshot | undefined;
  let snapshotsToList: PortableDatasetSnapshotSummary[] = [];
  const ids = ['portable-snapshot-1', 'backup-event-1'];
  const recoveryStore: PortableDatasetRecoveryStore = {
    async withSession(intent, datasetId, execute) {
      assert.equal(intent, 'snapshot');
      assert.equal(datasetId, 'portable-recovery-contract');
      return execute({
        current: {
          kind: 'present',
          dataset: datasetFixture(datasetId),
          cursor: 7,
          documents: [
            documentFixture(datasetId, 'document-z'),
            documentFixture(datasetId, 'document-a'),
          ],
        },
        async archiveSnapshot(publication) {
          publications.push(structuredClone(publication));
        },
        async publishRestore() {
          throw new Error('Snapshot creation must not publish a restore.');
        },
      });
    },
    async readSnapshot() {
      return structuredClone(snapshotToRead);
    },
    async listSnapshots() {
      return structuredClone(snapshotsToList);
    },
  };
  const protocol = createProtocol({
    runtime: {
      now: () => 1_234,
      randomId: () => nextFixtureValue(ids),
    },
    portableDatasetRecoveryStore: recoveryStore,
  });

  const snapshot = await protocol.createPortableDatasetSnapshotServerLocal({
    datasetId: 'portable-recovery-contract',
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    snapshotLabel: 'Known-good state',
  });

  assert.deepEqual(
    {
      snapshotId: snapshot.snapshotId,
      createdAt: snapshot.createdAt,
      cursor: snapshot.cursor,
      documentIds: snapshot.documents.map(document => document.documentId),
    },
    {
      snapshotId: 'portable-snapshot-1',
      createdAt: 1_234,
      cursor: 7,
      documentIds: ['document-a', 'document-z'],
    },
    'Official snapshot creation composes one deterministic, sorted current-state recovery point'
  );
  assert.deepEqual(
    publications,
    [
      {
        snapshot,
        event: {
          datasetId: 'portable-recovery-contract',
          eventId: 'backup-event-1',
          eventType: 'backup',
          actorDeviceId: 'portable-recovery-operator',
          actorDisplayName: 'Portable recovery operator',
          occurredAt: 1_234,
          snapshotId: 'portable-snapshot-1',
          snapshotLabel: 'Known-good state',
        },
      },
    ],
    'Official snapshot creation archives the snapshot and its attributed Backup event together'
  );

  snapshotsToList = [
    summarizePortableDatasetSnapshot({
      ...structuredClone(snapshot),
      snapshotId: 'snapshot-older',
      createdAt: 1_000,
    }),
    summarizePortableDatasetSnapshot({
      ...structuredClone(snapshot),
      snapshotId: 'snapshot-newer',
      createdAt: 2_000,
    }),
  ];
  const listedSnapshots = await protocol.listPortableDatasetSnapshotsServerLocal(
    'portable-recovery-contract'
  );
  assert.deepEqual(
    listedSnapshots.map(listed => ({
      snapshotId: listed.snapshotId,
      createdAt: listed.createdAt,
      documentCount: listed.documentCount,
    })),
    [
      { snapshotId: 'snapshot-newer', createdAt: 2_000, documentCount: 2 },
      { snapshotId: 'snapshot-older', createdAt: 1_000, documentCount: 2 },
    ],
    'persisted snapshots are discoverable as newest-first summaries without loading payloads into UI state'
  );
  assert.ok(listedSnapshots[0]);
  assert.equal('documents' in listedSnapshots[0], false);

  snapshotsToList = [
    {
      ...summarizePortableDatasetSnapshot(snapshot),
      datasetId: 'foreign-dataset',
    },
  ];
  await assert.rejects(
    () => protocol.listPortableDatasetSnapshotsServerLocal('portable-recovery-contract'),
    /another Team dataset/,
    'snapshot discovery rejects corrupt persisted dataset identity'
  );
  snapshotsToList = [];

  snapshotToRead = { ...structuredClone(snapshot), snapshotId: 'wrong-snapshot-id' };
  await assert.rejects(
    () =>
      protocol.getPortableDatasetSnapshotServerLocal(
        'portable-recovery-contract',
        'portable-snapshot-1'
      ),
    /identity does not match portable-snapshot-1/,
    'Official snapshot retrieval rejects a stored record with the wrong embedded identity'
  );
  snapshotToRead = {
    ...structuredClone(snapshot),
    dataset: datasetFixture('foreign-dataset'),
    documents: snapshot.documents.map(document => ({
      ...structuredClone(document),
      datasetId: 'foreign-dataset',
    })),
  };
  await assert.rejects(
    () =>
      protocol.getPortableDatasetSnapshotServerLocal(
        'portable-recovery-contract',
        'portable-snapshot-1'
      ),
    /does not match the target Team dataset/,
    'Official snapshot retrieval rejects foreign embedded dataset identity'
  );
});

await test('requires confirmation before any destructive restore writes', async () => {
  const snapshot = snapshotFixture();
  const destructiveOperations: string[] = [];
  const confirmationProtocol = createProtocol({
    runtime: {
      now: () => 2_000,
      randomId: () => 'unused-confirmation-id',
    },
    portableDatasetRecoveryStore: {
      async withSession(intent, _datasetId, execute) {
        assert.equal(intent, 'restore');
        return execute({
          current: {
            kind: 'present',
            dataset: datasetFixture('portable-recovery-contract'),
            cursor: snapshot.cursor,
            documents: snapshot.documents,
          },
          async archiveSnapshot() {
            destructiveOperations.push('archive');
          },
          async publishRestore() {
            destructiveOperations.push('publish');
          },
        });
      },
      async readSnapshot() {
        return undefined;
      },
    },
  });
  const confirmation = await confirmationProtocol.restorePortableDatasetSnapshotServerLocal({
    datasetId: 'portable-recovery-contract',
    snapshot,
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    warningAccepted: false,
    typedDatasetName: '',
  });
  assert.deepEqual(
    { confirmation, destructiveOperations },
    {
      confirmation: {
        status: 'confirmation-required',
        requiredDatasetName: 'Portable recovery contract dataset',
      },
      destructiveOperations: [],
    },
    'An unconfirmed destructive restore returns the required name without writing anything'
  );
});

await test('archives a safety snapshot before publishing a complete restore plan', async () => {
  const restoreOperations: (string | PortableDatasetSnapshotPublication)[] = [];
  const restoreTimes = [3_000, 4_000];
  const restoreIds = ['safety-snapshot-1', 'safety-backup-event-1', 'restore-event-1'];
  const { currentDocument, obsoleteDocument, restoreSource } = restoreFixture();
  let restorePublication: PortableDatasetRestorePublication | undefined;
  const successfulRestoreProtocol = createProtocol({
    runtime: {
      now: () => nextFixtureValue(restoreTimes),
      randomId: () => nextFixtureValue(restoreIds),
    },
    portableDatasetRecoveryStore: {
      async withSession(intent, _datasetId, execute) {
        assert.equal(intent, 'restore');
        return execute({
          current: {
            kind: 'present',
            dataset: datasetFixture('portable-recovery-contract'),
            cursor: 10,
            documents: [obsoleteDocument, currentDocument],
          },
          async archiveSnapshot(publication) {
            restoreOperations.push('archive');
            restoreOperations.push(structuredClone(publication));
          },
          async publishRestore(publication) {
            restoreOperations.push('publish');
            restorePublication = structuredClone(publication);
          },
        });
      },
      async readSnapshot() {
        return undefined;
      },
    },
  });
  const restored = await successfulRestoreProtocol.restorePortableDatasetSnapshotServerLocal({
    datasetId: 'portable-recovery-contract',
    snapshot: restoreSource,
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    warningAccepted: true,
    typedDatasetName: 'Portable recovery contract dataset',
    reason: 'Contract recovery',
  });
  assert.equal(restored.status, 'restored');
  assert.deepEqual(
    {
      operationOrder: restoreOperations.filter(operation => typeof operation === 'string'),
      safetySnapshot: restored.safetySnapshot,
      publication: restorePublication,
      result: {
        status: restored.status,
        restoredDocuments: restored.restoredDocuments,
        cursor: restored.cursor,
        event: restored.event,
      },
    },
    {
      operationOrder: ['archive', 'publish'],
      safetySnapshot: {
        protocolVersion: 1 as const,
        snapshotId: 'safety-snapshot-1',
        snapshotLabel: 'Pre-restore safety snapshot for Restore source',
        createdAt: 3_000,
        createdBy: {
          actorDeviceId: 'portable-recovery-operator',
          actorDisplayName: 'Portable recovery operator',
        },
        dataset: datasetFixture('portable-recovery-contract'),
        cursor: 10,
        documents: [currentDocument, obsoleteDocument],
      },
      publication: expectedRestorePublication(),
      result: {
        status: 'restored',
        restoredDocuments: expectedRestorePublication().restoredDocuments,
        cursor: 12,
        event: expectedRestorePublication().event,
      },
    },
    'A confirmed restore archives safety before publishing one complete Official recovery plan'
  );
});

await test('restores poisoned state using null-payload tombstones', async () => {
  const { restoreSource } = restoreFixture();

  let nextId = 0;
  let publication: PortableDatasetRestorePublication | undefined;
  const poisoned = documentFixture('portable-recovery-contract', 'poisoned-obsolete-document');
  poisoned.payload.gameData = { invalidNumber: Number.NaN };
  const poisonedProtocol = createProtocol({
    runtime: { now: () => 5_000, randomId: () => `poison-recovery-${++nextId}` },
    portableDatasetRecoveryStore: {
      async withSession(_intent, _datasetId, execute) {
        return execute({
          current: {
            kind: 'present',
            dataset: restoreSource.dataset,
            cursor: 10,
            documents: [poisoned],
          },
          async archiveSnapshot() {
            throw new Error('Malformed data cannot be archived.');
          },
          async publishRestore(value) {
            publication = structuredClone(value);
          },
        });
      },
    },
  });
  const request = {
    datasetId: restoreSource.dataset.datasetId,
    snapshot: restoreSource,
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    warningAccepted: true,
    typedDatasetName: restoreSource.dataset.displayName,
  };
  const challenge = await poisonedProtocol.restorePortableDatasetSnapshotServerLocal(request);
  assert.equal(challenge.status, 'emergency-override-required');
  const result = await poisonedProtocol.restorePortableDatasetSnapshotServerLocal({
    ...request,
    emergencyOverrideToken: challenge.emergencyOverrideToken,
  });
  assert.equal(result.status, 'restored');
  assert.ok(publication);
  const restoredPublication = publication;
  const deletion = restoredPublication.restoredDocuments.find(
    document => document.documentId === poisoned.documentId
  );
  assert.ok(deletion);
  assert.equal(deletion.tombstone, true);
  assert.equal(
    deletion.payload,
    null,
    'restore must not republish malformed obsolete payloads in tombstones'
  );
  assert.doesNotThrow(() =>
    decodePortableDatasetSnapshot({
      ...restoreSource,
      cursor: restoredPublication.cursor,
      documents: [...restoredPublication.restoredDocuments],
    })
  );
});

await test('requires a scoped emergency override and prevents successful override replay', async () => {
  const { currentDocument, restoreSource } = restoreFixture();
  let failedSafetyPublishCount = 0;
  const failedSafetyIds = [
    'failed-safety-snapshot-1',
    'failed-safety-backup-event-1',
    'emergency-override-1',
  ];
  const failedSafetyProtocol = createProtocol({
    runtime: {
      now: () => 5_000,
      randomId: () => nextFixtureValue(failedSafetyIds),
    },
    portableDatasetRecoveryStore: {
      async withSession(intent, _datasetId, execute) {
        assert.equal(intent, 'restore');
        return execute({
          current: {
            kind: 'present',
            dataset: datasetFixture('portable-recovery-contract'),
            cursor: 10,
            documents: [currentDocument],
          },
          async archiveSnapshot() {
            throw new Error('Safety archive is unavailable.');
          },
          async publishRestore() {
            failedSafetyPublishCount += 1;
          },
        });
      },
      async readSnapshot() {
        return undefined;
      },
    },
  });
  const overrideRequired = await failedSafetyProtocol.restorePortableDatasetSnapshotServerLocal({
    datasetId: 'portable-recovery-contract',
    snapshot: restoreSource,
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    warningAccepted: true,
    typedDatasetName: 'Portable recovery contract dataset',
  });
  assert.deepEqual(
    { overrideRequired, failedSafetyPublishCount },
    {
      overrideRequired: {
        status: 'emergency-override-required',
        safetySnapshotError: 'Safety archive is unavailable.',
        emergencyOverrideToken: 'emergency-override-1',
        emergencyOverrideExpiresAt: 305_000,
      },
      failedSafetyPublishCount: 0,
    },
    'A failed Pre-restore safety snapshot requires a scoped override before publication'
  );

  failedSafetyIds.push(
    'failed-safety-snapshot-2',
    'failed-safety-backup-event-2',
    'override-restore-event-1'
  );
  assert.equal(overrideRequired.status, 'emergency-override-required');
  const overrideRestore = await failedSafetyProtocol.restorePortableDatasetSnapshotServerLocal({
    datasetId: 'portable-recovery-contract',
    snapshot: restoreSource,
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    warningAccepted: true,
    typedDatasetName: 'Portable recovery contract dataset',
    emergencyOverrideToken: overrideRequired.emergencyOverrideToken,
  });
  failedSafetyIds.push(
    'failed-safety-snapshot-3',
    'failed-safety-backup-event-3',
    'emergency-override-2'
  );
  assert.equal(overrideRestore.status, 'restored');
  const replayedOverride = await failedSafetyProtocol.restorePortableDatasetSnapshotServerLocal({
    datasetId: 'portable-recovery-contract',
    snapshot: restoreSource,
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    warningAccepted: true,
    typedDatasetName: 'Portable recovery contract dataset',
    emergencyOverrideToken: overrideRequired.emergencyOverrideToken,
  });
  assert.deepEqual(
    {
      overrideRestore: {
        status: overrideRestore.status,
        safetySnapshot: overrideRestore.safetySnapshot,
      },
      replayedOverride,
      failedSafetyPublishCount,
    },
    {
      overrideRestore: { status: 'restored', safetySnapshot: undefined },
      replayedOverride: {
        status: 'emergency-override-required',
        safetySnapshotError: 'Safety archive is unavailable.',
        emergencyOverrideToken: 'emergency-override-2',
        emergencyOverrideExpiresAt: 305_000,
      },
      failedSafetyPublishCount: 1,
    },
    'An Emergency override is scoped to one snapshot restore and cannot be replayed after success'
  );
});

await test('rejects an emergency override after changed snapshot', async () => {
  await assertEmergencyOverrideContextMismatch({
    label: 'changed snapshot',
    mutateInput: input => ({
      ...input,
      snapshot: { ...input.snapshot, snapshotLabel: 'Changed restore source' },
    }),
  });
});

await test('rejects an emergency override after changed current state', async () => {
  await assertEmergencyOverrideContextMismatch({
    label: 'changed current state',
    mutateCurrent: current => ({ ...current, cursor: current.cursor + 1 }),
  });
});

await test('rejects an emergency override after changed actor', async () => {
  await assertEmergencyOverrideContextMismatch({
    label: 'changed actor',
    mutateInput: input => ({ ...input, actorDisplayName: 'Another recovery operator' }),
  });
});

await test('rejects an emergency override after changed reason', async () => {
  await assertEmergencyOverrideContextMismatch({
    label: 'changed reason',
    mutateInput: input => ({ ...input, reason: 'Another recovery reason' }),
  });
});

await test('rejects an emergency override after changed required name', async () => {
  await assertEmergencyOverrideContextMismatch({
    label: 'changed required name',
    mutateCurrent: current => ({
      ...current,
      dataset: { ...current.dataset, displayName: 'Renamed recovery contract dataset' },
    }),
    mutateInput: input => ({
      ...input,
      typedDatasetName: 'Renamed recovery contract dataset',
    }),
  });
});

await test('expires emergency overrides at the advertised deadline', async () => {
  const { currentDocument, restoreSource } = restoreFixture();
  let expiryNow = 20_000;
  let expiryId = 0;
  let expiryPublishCount = 0;
  const expiryProtocol = createProtocol({
    runtime: {
      now: () => expiryNow,
      randomId: () => `expiry-override-${++expiryId}-identifier`,
    },
    portableDatasetRecoveryStore: {
      async withSession(_intent, _datasetId, execute) {
        return execute({
          current: {
            kind: 'present',
            dataset: datasetFixture('portable-recovery-contract'),
            cursor: 10,
            documents: [currentDocument],
          },
          async archiveSnapshot() {
            throw new Error('Safety archive is unavailable.');
          },
          async publishRestore() {
            expiryPublishCount += 1;
          },
        });
      },
      async readSnapshot() {
        return undefined;
      },
      async listSnapshots() {
        return [];
      },
    },
  });
  const expiryInput = {
    datasetId: 'portable-recovery-contract',
    snapshot: restoreSource,
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    warningAccepted: true,
    typedDatasetName: 'Portable recovery contract dataset',
    reason: 'Expiry contract',
  };
  const expiringOverride =
    await expiryProtocol.restorePortableDatasetSnapshotServerLocal(expiryInput);
  assert.equal(expiringOverride.status, 'emergency-override-required');
  expiryNow = expiringOverride.emergencyOverrideExpiresAt;
  const expiredOverride = await expiryProtocol.restorePortableDatasetSnapshotServerLocal({
    ...expiryInput,
    emergencyOverrideToken: expiringOverride.emergencyOverrideToken,
  });
  assert.equal(expiredOverride.status, 'emergency-override-required');
  assert.notEqual(
    expiredOverride.emergencyOverrideToken,
    expiringOverride.emergencyOverrideToken,
    'an override expires exactly at its advertised expiry'
  );
  assert.equal(expiryPublishCount, 0, 'an expired override cannot publish a restore');
});

await test('consumes an emergency override even when publication fails', async () => {
  const { currentDocument, restoreSource } = restoreFixture();
  let failedOverridePublicationCount = 0;
  let failedOverrideId = 0;
  const failedOverrideProtocol = createProtocol({
    runtime: {
      now: () => 30_000,
      randomId: () => `failed-override-${++failedOverrideId}-identifier`,
    },
    portableDatasetRecoveryStore: {
      async withSession(_intent, _datasetId, execute) {
        return execute({
          current: {
            kind: 'present',
            dataset: datasetFixture('portable-recovery-contract'),
            cursor: 10,
            documents: [currentDocument],
          },
          async archiveSnapshot() {
            throw new Error('Safety archive is unavailable.');
          },
          async publishRestore() {
            failedOverridePublicationCount += 1;
            throw new Error('Override restore publication failed.');
          },
        });
      },
      async readSnapshot() {
        return undefined;
      },
      async listSnapshots() {
        return [];
      },
    },
  });
  const failedOverrideInput = {
    datasetId: 'portable-recovery-contract',
    snapshot: restoreSource,
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    warningAccepted: true,
    typedDatasetName: 'Portable recovery contract dataset',
    reason: 'Failed override publication contract',
  };
  const failedOverrideChallenge =
    await failedOverrideProtocol.restorePortableDatasetSnapshotServerLocal(failedOverrideInput);
  assert.equal(failedOverrideChallenge.status, 'emergency-override-required');
  await assert.rejects(
    () =>
      failedOverrideProtocol.restorePortableDatasetSnapshotServerLocal({
        ...failedOverrideInput,
        emergencyOverrideToken: failedOverrideChallenge.emergencyOverrideToken,
      }),
    /Override restore publication failed/
  );
  const consumedAfterFailure =
    await failedOverrideProtocol.restorePortableDatasetSnapshotServerLocal({
      ...failedOverrideInput,
      emergencyOverrideToken: failedOverrideChallenge.emergencyOverrideToken,
    });
  assert.equal(consumedAfterFailure.status, 'emergency-override-required');
  assert.notEqual(
    consumedAfterFailure.emergencyOverrideToken,
    failedOverrideChallenge.emergencyOverrideToken,
    'a failed publication still consumes the destructive override before writes begin'
  );
  assert.equal(failedOverridePublicationCount, 1);
});

await test('reconciles orphaned documents when retrying a partial restore', async () => {
  const { restoreSource } = restoreFixture();
  let partialPublication: PortableDatasetRestorePublication | undefined;
  const partialSource = {
    ...structuredClone(restoreSource),
    documents: [documentFixture('portable-recovery-contract', 'desired-document-b')],
  };
  const partialProtocol = createProtocol({
    runtime: {
      now: () => 40_000,
      randomId: () => 'partial-restore-event-identifier',
    },
    portableDatasetRecoveryStore: {
      async withSession(_intent, _datasetId, execute) {
        return execute({
          current: {
            kind: 'partial',
            cursor: 7,
            documents: [documentFixture('portable-recovery-contract', 'orphan-document-a')],
          },
          async archiveSnapshot() {
            throw new Error('A partial namespace cannot publish a normal safety snapshot.');
          },
          async publishRestore(publication) {
            partialPublication = structuredClone(publication);
          },
        });
      },
      async readSnapshot() {
        return undefined;
      },
      async listSnapshots() {
        return [];
      },
    },
  });
  const partialRestore = await partialProtocol.restorePortableDatasetSnapshotServerLocal({
    datasetId: 'portable-recovery-contract',
    snapshot: partialSource,
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    warningAccepted: true,
    typedDatasetName: 'Portable recovery contract dataset',
    reason: 'Recover a partially published fresh restore',
  });
  assert.equal(partialRestore.status, 'restored');
  assert.ok(partialPublication);
  assert.deepEqual(
    {
      status: partialRestore.status,
      cursor: partialRestore.cursor,
      documents: partialPublication.restoredDocuments.map(document => ({
        documentId: document.documentId,
        tombstone: document.tombstone,
      })),
    },
    {
      status: 'restored',
      cursor: 9,
      documents: [
        { documentId: 'desired-document-b', tombstone: false },
        { documentId: 'orphan-document-a', tombstone: true },
      ],
    },
    'retrying a fresh restore reconciles orphaned partial documents instead of treating the namespace as empty'
  );
});

await test('reports the durable safety snapshot when restore publication fails', async () => {
  const { currentDocument, restoreSource } = restoreFixture();
  const failingPublicationIds = [
    'publication-safety-snapshot-1',
    'publication-safety-event-1',
    'publication-restore-event-1',
  ];
  const failingPublicationProtocol = createProtocol({
    runtime: {
      now: () => 6_000,
      randomId: () => nextFixtureValue(failingPublicationIds),
    },
    portableDatasetRecoveryStore: {
      async withSession(intent, _datasetId, execute) {
        assert.equal(intent, 'restore');
        return execute({
          current: {
            kind: 'present',
            dataset: datasetFixture('portable-recovery-contract'),
            cursor: 10,
            documents: [currentDocument],
          },
          async archiveSnapshot() {},
          async publishRestore() {
            throw new Error('Restore publication failed.');
          },
        });
      },
      async readSnapshot() {
        return undefined;
      },
    },
  });
  await assert.rejects(
    () =>
      failingPublicationProtocol.restorePortableDatasetSnapshotServerLocal({
        datasetId: 'portable-recovery-contract',
        snapshot: restoreSource,
        actorDeviceId: 'portable-recovery-operator',
        actorDisplayName: 'Portable recovery operator',
        warningAccepted: true,
        typedDatasetName: 'Portable recovery contract dataset',
      }),
    error => {
      assert.ok(error instanceof ServerLocalRestoreFailedError);
      assert.ok(error.cause instanceof Error);
      assert.deepEqual(
        {
          name: error.name,
          safetySnapshotId: error.safetySnapshotId,
          cause: error.cause?.message,
        },
        {
          name: 'ServerLocalRestoreFailedError',
          safetySnapshotId: 'publication-safety-snapshot-1',
          cause: 'Restore publication failed.',
        }
      );
      return true;
    },
    'A failed publication reports the durable safety snapshot and preserves its cause'
  );
});

await test('serializes recovery sessions for the same dataset', async () => {
  const serializedState = createInMemoryRecoveryState('serialized-recovery-contract');
  const serializedStore = new InMemoryPortableDatasetRecoveryStore({
    loadDataset: datasetId =>
      datasetId === serializedState.dataset.datasetId ? serializedState : undefined,
    createDataset: () => serializedState,
  });
  const sessionOrder: string[] = [];
  let releaseFirstSession!: () => void;
  let markFirstSessionStarted!: () => void;
  const firstSessionStarted = new Promise<void>(resolve => {
    markFirstSessionStarted = resolve;
  });
  const firstSessionGate = new Promise<void>(resolve => {
    releaseFirstSession = resolve;
  });
  const firstSession = serializedStore.withSession(
    'snapshot',
    serializedState.dataset.datasetId,
    async () => {
      sessionOrder.push('first-start');
      markFirstSessionStarted();
      await firstSessionGate;
      sessionOrder.push('first-end');
    }
  );
  await firstSessionStarted;
  const secondSession = serializedStore.withSession(
    'restore',
    serializedState.dataset.datasetId,
    async () => {
      sessionOrder.push('second-start');
      sessionOrder.push('second-end');
    }
  );
  await Promise.resolve();
  assert.deepEqual(
    sessionOrder,
    ['first-start'],
    'A second in-memory recovery session cannot overlap the active dataset session'
  );
  releaseFirstSession();
  await Promise.all([firstSession, secondSession]);
  assert.deepEqual(
    sessionOrder,
    ['first-start', 'first-end', 'second-start', 'second-end'],
    'In-memory recovery sessions resume in dataset order after exclusive access is released'
  );
});

function datasetFixture(datasetId: string) {
  return {
    datasetId,
    displayName: 'Portable recovery contract dataset',
    createdAt: 100,
    createdByDeviceId: 'portable-recovery-operator',
  };
}

function documentFixture(datasetId: string, documentId: string) {
  return {
    datasetId,
    documentId,
    documentType: 'match-scouting-entry' as const,
    scopeKey: '2026miket',
    revision: 1,
    updatedAt: 100,
    updatedByDeviceId: 'portable-recovery-client',
    tombstone: false,
    payload: matchScoutingPayload(documentId, { comments: documentId }),
  };
}

function expectedRestorePublication() {
  const restoredDocument = {
    ...documentFixture('portable-recovery-contract', 'document-a'),
    revision: 5,
    updatedAt: 4_000,
    updatedByDeviceId: 'portable-recovery-operator',
    payload: matchScoutingPayload('document-a', { comments: 'known-good snapshot state' }),
  };
  const tombstone = {
    ...documentFixture('portable-recovery-contract', 'obsolete-document'),
    revision: 3,
    updatedAt: 4_000,
    updatedByDeviceId: 'portable-recovery-operator',
    tombstone: true,
    payload: null,
  };
  const event = {
    datasetId: 'portable-recovery-contract',
    eventId: 'restore-event-1',
    eventType: 'restore',
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    occurredAt: 4_000,
    snapshotId: 'restore-source-1',
    snapshotLabel: 'Restore source',
    reason: 'Contract recovery',
  };
  return {
    dataset: datasetFixture('portable-recovery-contract'),
    restoredDocuments: [restoredDocument, tombstone],
    changes: [
      {
        datasetId: 'portable-recovery-contract',
        cursor: 11,
        documentId: 'document-a',
        documentType: 'match-scouting-entry' as const,
        revision: 5,
        changedAt: 4_000,
        operation: 'upsert',
        authoritativeReplacement: { kind: 'restore', sourceId: 'restore-event-1' },
        document: restoredDocument,
      },
      {
        datasetId: 'portable-recovery-contract',
        cursor: 12,
        documentId: 'obsolete-document',
        documentType: 'match-scouting-entry' as const,
        revision: 3,
        changedAt: 4_000,
        operation: 'tombstone',
        authoritativeReplacement: { kind: 'restore', sourceId: 'restore-event-1' },
        document: tombstone,
      },
    ],
    cursor: 12,
    event,
    sharedEvent: {
      eventId: 'restore-event-1',
      actorDeviceId: 'portable-recovery-operator',
      actorDisplayName: 'Portable recovery operator',
      occurredAt: 4_000,
      snapshotId: 'restore-source-1',
      snapshotLabel: 'Restore source',
      reason: 'Contract recovery',
    },
  };
}

function createInMemoryRecoveryState(datasetId: string): InMemoryPortableDatasetRecoveryState {
  return {
    dataset: datasetFixture(datasetId),
    currentDocuments: new Map(),
    changes: [],
    events: [],
    sharedRestoreEvents: [],
    snapshots: new Map(),
    cursor: 0,
  };
}

function snapshotFixture(): PortableDatasetSnapshot {
  return {
    protocolVersion: 1 as const,
    snapshotId: 'portable-snapshot-1',
    snapshotLabel: 'Known-good state',
    createdAt: 1234,
    createdBy: {
      actorDeviceId: 'portable-recovery-operator',
      actorDisplayName: 'Portable recovery operator',
    },
    dataset: datasetFixture('portable-recovery-contract'),
    cursor: 7,
    documents: [
      documentFixture('portable-recovery-contract', 'document-a'),
      documentFixture('portable-recovery-contract', 'document-z'),
    ],
  };
}

function restoreFixture() {
  const snapshot = snapshotFixture();
  const currentDocument = {
    ...documentFixture('portable-recovery-contract', 'document-a'),
    revision: 4,
    payload: matchScoutingPayload('document-a', { comments: 'diverged current state' }),
  };
  const obsoleteDocument = {
    ...documentFixture('portable-recovery-contract', 'obsolete-document'),
    revision: 2,
  };
  const restoreSource = {
    ...structuredClone(snapshot),
    snapshotId: 'restore-source-1',
    snapshotLabel: 'Restore source',
    cursor: 7,
    documents: [
      {
        ...documentFixture('portable-recovery-contract', 'document-a'),
        payload: matchScoutingPayload('document-a', { comments: 'known-good snapshot state' }),
      },
    ],
  };
  return { currentDocument, obsoleteDocument, restoreSource };
}

async function assertEmergencyOverrideContextMismatch({
  label,
  mutateInput = input => input,
  mutateCurrent = current => current,
}: {
  label: string;
  mutateInput?: (
    input: RestorePortableDatasetSnapshotServerLocalInput
  ) => RestorePortableDatasetSnapshotServerLocalInput;
  mutateCurrent?: (
    current: Extract<PortableDatasetRecoveryCurrent, { kind: 'present' }>
  ) => Extract<PortableDatasetRecoveryCurrent, { kind: 'present' }>;
}) {
  const { currentDocument, restoreSource } = restoreFixture();
  let current: Extract<PortableDatasetRecoveryCurrent, { kind: 'present' }> = {
    kind: 'present',
    dataset: datasetFixture('portable-recovery-contract'),
    cursor: 10,
    documents: [structuredClone(currentDocument)],
  };
  let id = 0;
  let publishCount = 0;
  const contextProtocol = createProtocol({
    runtime: {
      now: () => 10_000,
      randomId: () => `${label.replaceAll(' ', '-')}-${++id}-identifier`,
    },
    portableDatasetRecoveryStore: {
      async withSession(_intent, _datasetId, execute) {
        return execute({
          current: structuredClone(current),
          async archiveSnapshot() {
            throw new Error('Safety archive is unavailable.');
          },
          async publishRestore() {
            publishCount += 1;
          },
        });
      },
      async readSnapshot() {
        return undefined;
      },
      async listSnapshots() {
        return [];
      },
    },
  });
  const baseInput = {
    datasetId: 'portable-recovery-contract',
    snapshot: structuredClone(restoreSource),
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    warningAccepted: true,
    typedDatasetName: 'Portable recovery contract dataset',
    reason: 'Original reason',
  };
  const challenge = await contextProtocol.restorePortableDatasetSnapshotServerLocal(baseInput);
  assert.equal(challenge.status, 'emergency-override-required');
  current = mutateCurrent(structuredClone(current));
  const changed = await contextProtocol.restorePortableDatasetSnapshotServerLocal({
    ...mutateInput(structuredClone(baseInput)),
    emergencyOverrideToken: challenge.emergencyOverrideToken,
  });
  assert.equal(changed.status, 'emergency-override-required', label);
  assert.notEqual(changed.emergencyOverrideToken, challenge.emergencyOverrideToken, label);
  assert.equal(publishCount, 0, `${label} cannot publish with the prior override`);
}

function nextFixtureValue<T>(values: T[]): T {
  const value = values.shift();
  assert.notEqual(value, undefined, 'The deterministic fixture sequence is exhausted.');
  return value!;
}

function createProtocol(options: {
  runtime: OfficialSyncProtocolRuntime;
  portableDatasetRecoveryStore: Pick<PortableDatasetRecoveryStore, 'withSession'> &
    Partial<Omit<PortableDatasetRecoveryStore, 'withSession'>>;
}): OfficialSyncProtocol {
  const unavailable = (): never => {
    throw new Error('This test must only use portable recovery capabilities.');
  };
  return new OfficialSyncProtocol(
    { withTransaction: unavailable },
    {
      createDataset: unavailable,
      withTransaction: unavailable,
      withGlobalRejoinReset: unavailable,
    },
    {
      createCredential: unavailable,
      provisionAuthority: unavailable,
      deprovisionAuthority: unavailable,
      withTransaction: unavailable,
    },
    {
      withSubmissionTransaction: unavailable,
      readBatches: unavailable,
      readBatch: unavailable,
      readSubmittedBatch: unavailable,
      withBatchTransaction: unavailable,
    },
    {
      runtime: options.runtime,
      portableDatasetRecoveryStore: {
        readSnapshot: unavailable,
        listSnapshots: unavailable,
        ...options.portableDatasetRecoveryStore,
      },
    }
  );
}
