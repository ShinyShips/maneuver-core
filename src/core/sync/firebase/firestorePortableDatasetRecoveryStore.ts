import {
  collection,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type {
  PortableDatasetRecoverySession,
  PortableDatasetRecoverySessionIntent,
  PortableDatasetRecoveryStore,
} from '../portableDatasetRecoveryProtocol';
import type { CanonicalSyncDocument, PortableDatasetSnapshot, TeamDataset } from '../types';
import type { ServerLocalSnapshotStore } from './serverLocalSnapshotStore';

interface FirestoreCursorMetadata {
  currentCursor?: number;
}

const DATASETS = 'datasets';
const DOCUMENTS = 'documents';
const CHANGES = 'document_changes';
const EVENTS = 'dataset_events';
const SHARED_RESTORE_EVENTS = 'shared_restore_events';
const METADATA = 'metadata';
const CURSOR = 'cursor';
const RESTORE_LOCK = 'restore_lock';
const MEMBERSHIP_RESET_LOCK = 'membership_reset_lock';
const RESTORE_DOCUMENTS_PER_BATCH = 200;

export class FirestorePortableDatasetRecoveryStore implements PortableDatasetRecoveryStore {
  constructor(
    private readonly firestore: Firestore,
    private readonly snapshotStore: ServerLocalSnapshotStore
  ) {}

  async withSession<TResult>(
    intent: PortableDatasetRecoverySessionIntent,
    datasetId: string,
    execute: (session: PortableDatasetRecoverySession) => Promise<TResult>
  ): Promise<TResult> {
    const operationId = crypto.randomUUID();
    let publicationCompleted = false;
    let restoreWritesStarted = false;
    const replacedFailedLock = await this.acquireRecoveryLock(datasetId, operationId, intent);
    try {
      const [datasetSnapshot, cursorSnapshot, documentSnapshots] = await Promise.all([
        getDoc(datasetRef(this.firestore, datasetId)),
        getDoc(cursorRef(this.firestore, datasetId)),
        getDocs(collection(datasetRef(this.firestore, datasetId), DOCUMENTS)),
      ]);
      const dataset = datasetSnapshot.data() as TeamDataset | undefined;
      return await execute({
        current: dataset
          ? {
              kind: 'present',
              dataset: structuredClone(dataset),
              cursor:
                (cursorSnapshot.data() as FirestoreCursorMetadata | undefined)?.currentCursor ?? 0,
              documents: documentSnapshots.docs.map(snapshot =>
                structuredClone(snapshot.data() as CanonicalSyncDocument)
              ),
            }
          : { kind: 'absent' },
        archiveSnapshot: async publication => {
          await this.snapshotStore.put(publication.snapshot);
          const batch = writeBatch(this.firestore);
          batch.set(
            datasetEventRef(this.firestore, datasetId, publication.event.eventId),
            publication.event
          );
          await batch.commit();
        },
        publishRestore: async publication => {
          for (
            let start = 0;
            start < publication.restoredDocuments.length;
            start += RESTORE_DOCUMENTS_PER_BATCH
          ) {
            restoreWritesStarted = true;
            const batch = writeBatch(this.firestore);
            const end = Math.min(
              start + RESTORE_DOCUMENTS_PER_BATCH,
              publication.restoredDocuments.length
            );
            for (let index = start; index < end; index += 1) {
              const document = publication.restoredDocuments[index]!;
              const change = publication.changes[index]!;
              batch.set(
                canonicalDocumentRef(
                  this.firestore,
                  datasetId,
                  document.documentType,
                  document.documentId
                ),
                document
              );
              batch.set(changeRef(this.firestore, datasetId, change.cursor), change);
            }
            await batch.commit();
          }

          const finalPublication = writeBatch(this.firestore);
          finalPublication.set(datasetRef(this.firestore, datasetId), publication.dataset);
          finalPublication.set(cursorRef(this.firestore, datasetId), {
            currentCursor: publication.cursor,
          });
          finalPublication.set(
            datasetEventRef(this.firestore, datasetId, publication.event.eventId),
            publication.event
          );
          finalPublication.set(
            sharedRestoreEventRef(this.firestore, datasetId, publication.event.eventId),
            publication.sharedEvent
          );
          finalPublication.delete(restoreLockRef(this.firestore, datasetId));
          await finalPublication.commit();
          publicationCompleted = true;
        },
      });
    } finally {
      if (!publicationCompleted) {
        if (restoreWritesStarted || replacedFailedLock) {
          await this.markRecoveryLockFailed(datasetId, operationId);
        } else {
          await this.releaseRecoveryLock(datasetId, operationId);
        }
      }
    }
  }

  async readSnapshot(
    datasetId: string,
    snapshotId: string
  ): Promise<PortableDatasetSnapshot | undefined> {
    return this.snapshotStore.get(datasetId, snapshotId);
  }

  private async acquireRecoveryLock(
    datasetId: string,
    operationId: string,
    intent: PortableDatasetRecoverySessionIntent
  ): Promise<boolean> {
    return runTransaction(this.firestore, async transaction => {
      const restoreReference = restoreLockRef(this.firestore, datasetId);
      const restoreSnapshot = await transaction.get(restoreReference);
      const membershipResetSnapshot = await transaction.get(
        membershipResetLockRef(this.firestore, datasetId)
      );
      const replacingFailedLock =
        restoreSnapshot.exists() &&
        restoreSnapshot.data()?.status === 'failed' &&
        intent === 'restore';
      if (restoreSnapshot.exists() && !replacingFailedLock) {
        throw new Error(
          restoreSnapshot.data()?.status === 'failed'
            ? `Remote sync dataset ${datasetId} has a failed recovery action requiring restore.`
            : `Remote sync dataset ${datasetId} already has a recovery action running.`
        );
      }
      if (membershipResetSnapshot.exists()) {
        throw new Error(`Remote sync dataset ${datasetId} has a membership reset running.`);
      }
      transaction.set(restoreReference, {
        operationId,
        acquiredAt: Date.now(),
        status: 'active',
      });
      return replacingFailedLock;
    });
  }

  private async markRecoveryLockFailed(datasetId: string, operationId: string): Promise<void> {
    await runTransaction(this.firestore, async transaction => {
      const reference = restoreLockRef(this.firestore, datasetId);
      const snapshot = await transaction.get(reference);
      if (snapshot.data()?.operationId === operationId) {
        transaction.set(reference, {
          ...snapshot.data(),
          status: 'failed',
          failedAt: Date.now(),
        });
      }
    });
  }

  private async releaseRecoveryLock(datasetId: string, operationId: string): Promise<void> {
    await runTransaction(this.firestore, async transaction => {
      const reference = restoreLockRef(this.firestore, datasetId);
      const snapshot = await transaction.get(reference);
      if (snapshot.data()?.operationId === operationId) {
        transaction.delete(reference);
      }
    });
  }
}

function datasetRef(firestore: Firestore, datasetId: string) {
  return doc(firestore, DATASETS, datasetId);
}

function cursorRef(firestore: Firestore, datasetId: string) {
  return doc(datasetRef(firestore, datasetId), METADATA, CURSOR);
}

function restoreLockRef(firestore: Firestore, datasetId: string) {
  return doc(datasetRef(firestore, datasetId), METADATA, RESTORE_LOCK);
}

function membershipResetLockRef(firestore: Firestore, datasetId: string) {
  return doc(datasetRef(firestore, datasetId), METADATA, MEMBERSHIP_RESET_LOCK);
}

function canonicalDocumentRef(
  firestore: Firestore,
  datasetId: string,
  documentType: string,
  documentId: string
) {
  return doc(datasetRef(firestore, datasetId), DOCUMENTS, `${documentType}_${documentId}`);
}

function changeRef(firestore: Firestore, datasetId: string, cursor: number) {
  return doc(datasetRef(firestore, datasetId), CHANGES, cursor.toString().padStart(16, '0'));
}

function datasetEventRef(firestore: Firestore, datasetId: string, eventId: string) {
  return doc(datasetRef(firestore, datasetId), EVENTS, eventId);
}

function sharedRestoreEventRef(firestore: Firestore, datasetId: string, eventId: string) {
  return doc(datasetRef(firestore, datasetId), SHARED_RESTORE_EVENTS, eventId);
}
