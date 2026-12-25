import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchScoutingPayload } from '../../remote-sync-document-fixtures.mjs';
import { createPortableDatasetRestorePlan } from '@/core/sync/portableDatasetRestorePlan';
import {
  MAX_PORTABLE_DATASET_SNAPSHOT_BYTES,
  assertPortableDatasetSnapshotJsonSize,
  assertPortableDatasetSnapshotSize,
  decodePortableDatasetSnapshot,
  getPortableDatasetSnapshotJsonByteLength,
} from '@/core/sync/portableDatasetSnapshot';
import type { CanonicalSyncDocument, PortableDatasetSnapshot } from '@/core/sync/types';

await test('enforces UTF-8 snapshot size limits and rejects unknown fields', async () => {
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

await test('replaces current records and deletes records missing from the backup', () => {
  const { currentDocument, obsoleteDocument, restoreSource } = restoreFixture();
  const plan = planRestore(restoreSource, [obsoleteDocument, currentDocument]);
  assert.deepEqual(
    plan,
    expectedRestorePlan(),
    'a restore advances every revision and cursor, and marks each change as authoritative'
  );
  assert.equal(currentDocument.revision, 4, 'planning does not modify the live records');
  assert.notEqual(plan.restoredDocuments[0]?.payload, restoreSource.documents[0]?.payload);
});

await test('refuses a backup from another team space', () => {
  const { restoreSource } = restoreFixture();
  assert.throws(
    () =>
      planRestore(
        {
          ...restoreSource,
          dataset: datasetFixture('foreign-dataset'),
          documents: [documentFixture('foreign-dataset', 'document-a')],
        },
        []
      ),
    /does not match the target Team dataset/
  );
});

await test('restores poisoned state using null-payload tombstones', () => {
  const { restoreSource } = restoreFixture();
  const poisoned = documentFixture('portable-recovery-contract', 'poisoned-obsolete-document');
  poisoned.payload.gameData = { invalidNumber: Number.NaN };
  const plan = planRestore(restoreSource, [poisoned]);
  const deletion = plan.restoredDocuments.find(
    document => document.documentId === poisoned.documentId
  );
  assert.equal(deletion?.tombstone, true);
  assert.equal(
    deletion?.payload,
    null,
    'restore must not republish malformed obsolete payloads in tombstones'
  );
  assert.doesNotThrow(() =>
    decodePortableDatasetSnapshot({
      ...restoreSource,
      cursor: plan.cursor,
      documents: plan.restoredDocuments,
    })
  );
});

function planRestore(snapshot: PortableDatasetSnapshot, currentDocuments: CanonicalSyncDocument[]) {
  return createPortableDatasetRestorePlan({
    datasetId: 'portable-recovery-contract',
    snapshot,
    currentDocuments,
    currentCursor: 10,
    occurredAt: 4_000,
    eventId: 'restore-event-1',
    actorDeviceId: 'portable-recovery-operator',
    actorDisplayName: 'Portable recovery operator',
    reason: 'Contract recovery',
  });
}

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

function expectedRestorePlan() {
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
