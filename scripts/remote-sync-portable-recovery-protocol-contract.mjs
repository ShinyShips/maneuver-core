import assert from 'node:assert/strict';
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
  const { OfficialSyncProtocol } = await vite.ssrLoadModule(
    '/src/core/sync/officialSyncProtocol.ts'
  );
  const { InMemoryPortableDatasetRecoveryStore } = await vite.ssrLoadModule(
    '/src/core/sync/testing/inMemoryPortableDatasetRecoveryStore.ts'
  );
  const publications = [];
  let snapshotToRead;
  const ids = ['portable-snapshot-1', 'backup-event-1'];
  const recoveryStore = {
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
  };
  const protocol = new OfficialSyncProtocol(
    {},
    {},
    {},
    {},
    {
      runtime: {
        now: () => 1_234,
        randomId: () => ids.shift(),
      },
      portableDatasetRecoveryStore: recoveryStore,
    }
  );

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

  const destructiveOperations = [];
  const confirmationProtocol = new OfficialSyncProtocol(
    {},
    {},
    {},
    {},
    {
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
    }
  );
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

  const restoreOperations = [];
  const restoreTimes = [3_000, 4_000];
  const restoreIds = ['safety-snapshot-1', 'safety-backup-event-1', 'restore-event-1'];
  const currentDocument = {
    ...documentFixture('portable-recovery-contract', 'document-a'),
    revision: 4,
    payload: { comments: 'diverged current state' },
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
        payload: { comments: 'known-good snapshot state' },
      },
    ],
  };
  let restorePublication;
  const successfulRestoreProtocol = new OfficialSyncProtocol(
    {},
    {},
    {},
    {},
    {
      runtime: {
        now: () => restoreTimes.shift(),
        randomId: () => restoreIds.shift(),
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
    }
  );
  const restored = await successfulRestoreProtocol.restorePortableDatasetSnapshotServerLocal({
    datasetId: 'portable-recovery-contract',
    snapshot: restoreSource,
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    warningAccepted: true,
    typedDatasetName: 'Portable recovery contract dataset',
    reason: 'Contract recovery',
  });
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
        protocolVersion: 1,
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

  let failedSafetyPublishCount = 0;
  const failedSafetyIds = [
    'failed-safety-snapshot-1',
    'failed-safety-backup-event-1',
    'emergency-override-1',
  ];
  const failedSafetyProtocol = new OfficialSyncProtocol(
    {},
    {},
    {},
    {},
    {
      runtime: {
        now: () => 5_000,
        randomId: () => failedSafetyIds.shift(),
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
    }
  );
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
      },
      failedSafetyPublishCount: 1,
    },
    'An Emergency override is scoped to one snapshot restore and cannot be replayed after success'
  );

  const failingPublicationIds = [
    'publication-safety-snapshot-1',
    'publication-safety-event-1',
    'publication-restore-event-1',
  ];
  const failingPublicationProtocol = new OfficialSyncProtocol(
    {},
    {},
    {},
    {},
    {
      runtime: {
        now: () => 6_000,
        randomId: () => failingPublicationIds.shift(),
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
    }
  );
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

  const serializedState = createInMemoryRecoveryState('serialized-recovery-contract');
  const serializedStore = new InMemoryPortableDatasetRecoveryStore({
    loadDataset: datasetId =>
      datasetId === serializedState.dataset.datasetId ? serializedState : undefined,
    createDataset: () => serializedState,
  });
  const sessionOrder = [];
  let releaseFirstSession;
  let markFirstSessionStarted;
  const firstSessionStarted = new Promise(resolve => {
    markFirstSessionStarted = resolve;
  });
  const firstSessionGate = new Promise(resolve => {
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

  console.log('Remote sync portable recovery protocol contract passed.');
} finally {
  await vite.close();
}

function datasetFixture(datasetId) {
  return {
    datasetId,
    displayName: 'Portable recovery contract dataset',
    createdAt: 100,
    createdByDeviceId: 'portable-recovery-operator',
  };
}

function documentFixture(datasetId, documentId) {
  return {
    datasetId,
    documentId,
    documentType: 'match-scouting-entry',
    scopeKey: '2026miket',
    revision: 1,
    updatedAt: 100,
    updatedByDeviceId: 'portable-recovery-client',
    tombstone: false,
    payload: { comments: documentId },
  };
}

function expectedRestorePublication() {
  const restoredDocument = {
    ...documentFixture('portable-recovery-contract', 'document-a'),
    revision: 5,
    updatedAt: 4_000,
    updatedByDeviceId: 'portable-recovery-operator',
    payload: { comments: 'known-good snapshot state' },
  };
  const tombstone = {
    ...documentFixture('portable-recovery-contract', 'obsolete-document'),
    revision: 3,
    updatedAt: 4_000,
    updatedByDeviceId: 'portable-recovery-operator',
    tombstone: true,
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
        documentType: 'match-scouting-entry',
        revision: 5,
        changedAt: 4_000,
        operation: 'upsert',
        document: restoredDocument,
      },
      {
        datasetId: 'portable-recovery-contract',
        cursor: 12,
        documentId: 'obsolete-document',
        documentType: 'match-scouting-entry',
        revision: 3,
        changedAt: 4_000,
        operation: 'tombstone',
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

function createInMemoryRecoveryState(datasetId) {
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
