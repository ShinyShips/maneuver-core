import {
  getDoc,
  getDocs,
  runTransaction,
  type Firestore,
  type Transaction,
} from 'firebase/firestore';
import type {
  PortableDatasetRecoverySession,
  PortableDatasetRecoverySessionIntent,
  PortableDatasetRecoveryStore,
} from '../portableDatasetRecoveryProtocol';
import type {
  BackupDatasetEventRecord,
  PortableDatasetSnapshot,
  PortableDatasetSnapshotSummary,
} from '../types';
import {
  canonicalDocumentRef,
  canonicalDocumentsCollection,
  changeRef,
  activeVersion,
  cursorRecord,
  cursorRef,
  datasetEventRef,
  datasetRef,
  fromFirestoreCanonicalDocument,
  operatorRef,
  readCurrentCursor,
  sharedRestoreEventRef,
  toFirestoreCanonicalChange,
  toFirestoreCanonicalDocument,
  toPortableTeamDataset,
  type FirestoreCanonicalDocumentRecord,
  type FirestoreDatasetOperatorRecord,
  type FirestoreTeamDatasetRecord,
} from './firestoreDatasetContext';
import type { ServerLocalSnapshotStore } from './serverLocalSnapshotStore';
import { FirestoreDatasetMutationOwnership } from './firestoreDatasetMutationOwnership';

const RESTORE_DOCUMENTS_PER_BATCH = 200;

export class FirestorePortableDatasetRecoveryStore implements PortableDatasetRecoveryStore {
  constructor(
    private readonly firestore: Firestore,
    private readonly snapshotStore: ServerLocalSnapshotStore,
    private readonly restoreOwnerUid?: string
  ) {}

  async withSession<TResult>(
    intent: PortableDatasetRecoverySessionIntent,
    datasetId: string,
    execute: (session: PortableDatasetRecoverySession) => Promise<TResult>
  ): Promise<TResult> {
    let publicationCompleted = false;
    let restoreWritesStarted = false;
    const ownership = await FirestoreDatasetMutationOwnership.acquire(
      this.firestore,
      datasetId,
      intent
    );
    try {
      const cursorSnapshot = await getDoc(cursorRef(this.firestore, datasetId));
      const version = activeVersion(cursorSnapshot);
      const [datasetSnapshot, documentSnapshots] = await Promise.all([
        getDoc(datasetRef(this.firestore, datasetId)),
        getDocs(canonicalDocumentsCollection(this.firestore, datasetId, version)),
      ]);
      const dataset = datasetSnapshot.data() as FirestoreTeamDatasetRecord | undefined;
      const canonicalDocumentRecords = documentSnapshots.docs.map(
        snapshot => snapshot.data() as FirestoreCanonicalDocumentRecord
      );
      const documents = canonicalDocumentRecords.map(record =>
        structuredClone(fromFirestoreCanonicalDocument(record))
      );
      const cursor = Math.max(
        readCurrentCursor(cursorSnapshot),
        ...canonicalDocumentRecords.map(record =>
          Number.isSafeInteger(record.lastChangeCursor) && record.lastChangeCursor >= 0
            ? record.lastChangeCursor
            : 0
        )
      );
      const targetOwnerUid = dataset?.ownerUid ?? normalizeRestoreOwnerUid(this.restoreOwnerUid);
      if (intent === 'restore' && targetOwnerUid === undefined) {
        throw new Error(
          `Restoring absent Firebase dataset ${datasetId} requires a provider-local target owner UID.`
        );
      }
      return await execute({
        current: dataset
          ? {
              kind: 'present',
              dataset: structuredClone(toPortableTeamDataset(dataset)),
              cursor,
              documents,
            }
          : documents.length > 0 || cursorSnapshot.exists()
            ? { kind: 'partial', cursor, documents }
            : { kind: 'absent' },
        archiveSnapshot: async publication => {
          await ownership.commit(() => undefined);
          const receipt = await this.snapshotStore.stage(publication);
          await ownership.commit(transaction =>
            this.recordBackupEventInTransaction(transaction, publication.event)
          );
          // The staged snapshot is an immutable recovery point. Completing its
          // local receipt acknowledges the fenced Backup event, not a new mutation.
          await this.snapshotStore.complete(receipt);
        },
        publishRestore: async publication => {
          if (targetOwnerUid === undefined) {
            throw new Error(
              `Restoring absent Firebase dataset ${datasetId} requires a provider-local target owner UID.`
            );
          }
          for (
            let start = 0;
            start < publication.restoredDocuments.length;
            start += RESTORE_DOCUMENTS_PER_BATCH
          ) {
            restoreWritesStarted = true;
            const end = Math.min(
              start + RESTORE_DOCUMENTS_PER_BATCH,
              publication.restoredDocuments.length
            );
            await ownership.commit(batch => {
              for (let index = start; index < end; index += 1) {
                const document = publication.restoredDocuments[index]!;
                const change = publication.changes[index]!;
                batch.set(
                  canonicalDocumentRef(
                    this.firestore,
                    datasetId,
                    document.documentType,
                    document.documentId,
                    version
                  ),
                  toFirestoreCanonicalDocument(document, change.cursor)
                );
                batch.set(
                  changeRef(this.firestore, datasetId, change.cursor, version),
                  toFirestoreCanonicalChange(change)
                );
              }
            });
          }

          await ownership.commit(finalPublication => {
            finalPublication.set(datasetRef(this.firestore, datasetId), {
              ...publication.dataset,
              ownerUid: targetOwnerUid,
            });
            if (!dataset) {
              const operatorRecord: FirestoreDatasetOperatorRecord = {
                datasetId,
                uid: targetOwnerUid,
                role: 'owner',
                createdAt: publication.dataset.createdAt,
              };
              finalPublication.set(
                operatorRef(this.firestore, datasetId, targetOwnerUid),
                operatorRecord
              );
            }
            finalPublication.set(
              cursorRef(this.firestore, datasetId),
              cursorRecord(publication.cursor, version),
              { merge: true }
            );
            finalPublication.set(
              datasetEventRef(this.firestore, datasetId, publication.event.eventId),
              publication.event
            );
            finalPublication.set(
              sharedRestoreEventRef(this.firestore, datasetId, publication.event.eventId),
              publication.sharedEvent
            );
          }, true);
          publicationCompleted = true;
        },
      });
    } finally {
      if (!publicationCompleted) {
        await ownership.finish(restoreWritesStarted || ownership.recoveringInterruptedMutation);
      }
    }
  }

  async readSnapshot(
    datasetId: string,
    snapshotId: string
  ): Promise<PortableDatasetSnapshot | undefined> {
    const completed = await this.snapshotStore.get(datasetId, snapshotId);
    if (completed) return completed;
    await this.reconcilePendingSnapshotArchives(datasetId, snapshotId);
    return this.snapshotStore.get(datasetId, snapshotId);
  }

  async listSnapshots(datasetId: string): Promise<readonly PortableDatasetSnapshotSummary[]> {
    await this.reconcilePendingSnapshotArchives(datasetId);
    return this.snapshotStore.list(datasetId);
  }

  private async reconcilePendingSnapshotArchives(
    datasetId: string,
    requestedSnapshotId?: string
  ): Promise<void> {
    const pending = await this.snapshotStore.listPending(datasetId);
    for (const publication of pending) {
      if (requestedSnapshotId && publication.snapshot.snapshotId !== requestedSnapshotId) continue;
      try {
        await this.recordBackupEvent(publication.event);
        await this.snapshotStore.complete({
          datasetId,
          snapshotId: publication.snapshot.snapshotId,
          eventId: publication.event.eventId,
        });
      } catch (error) {
        if (requestedSnapshotId) throw error;
        // Keep the receipt pending for retry without hiding unrelated completed archives.
        console.warn('Pending portable snapshot archive requires reconciliation.', {
          datasetId,
          snapshotId: publication.snapshot.snapshotId,
          eventId: publication.event.eventId,
        });
      }
    }
  }

  private async recordBackupEvent(event: BackupDatasetEventRecord): Promise<void> {
    await runTransaction(this.firestore, transaction =>
      this.recordBackupEventInTransaction(transaction, event)
    );
  }

  private async recordBackupEventInTransaction(
    transaction: Transaction,
    event: BackupDatasetEventRecord
  ): Promise<void> {
    const reference = datasetEventRef(this.firestore, event.datasetId, event.eventId);
    const existing = await transaction.get(reference);
    if (existing.exists()) {
      if (!backupEventsMatch(existing.data(), event)) {
        throw new Error(`Backup event identity collision: ${event.eventId}.`);
      }
      return;
    }
    transaction.set(reference, event);
  }
}

function normalizeRestoreOwnerUid(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > 128 || normalized.includes('/')) {
    throw new Error('Firebase restore owner UID must be a valid non-empty Firebase Auth UID.');
  }
  return normalized;
}

function backupEventsMatch(value: unknown, expected: BackupDatasetEventRecord): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const event = value as Partial<BackupDatasetEventRecord>;
  return (
    event.datasetId === expected.datasetId &&
    event.eventId === expected.eventId &&
    event.eventType === expected.eventType &&
    event.actorDeviceId === expected.actorDeviceId &&
    event.actorDisplayName === expected.actorDisplayName &&
    event.occurredAt === expected.occurredAt &&
    event.snapshotId === expected.snapshotId &&
    event.snapshotLabel === expected.snapshotLabel
  );
}
