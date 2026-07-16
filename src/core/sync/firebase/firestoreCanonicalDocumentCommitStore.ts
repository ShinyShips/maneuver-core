import { doc, runTransaction, type Firestore } from 'firebase/firestore';
import type {
  CanonicalDocumentCommitDecider,
  CanonicalDocumentCommitRequest,
  CanonicalDocumentCommitStore,
  DatasetMutationLock,
} from '../officialSyncProtocol';
import type {
  CanonicalSyncDocument,
  JoinedDeviceIdentity,
  PushDocumentsResult,
} from '../types';

const DATASETS = 'datasets';
const DOCUMENTS = 'documents';
const CHANGES = 'document_changes';
const DEVICES = 'devices';
const METADATA = 'metadata';
const CURSOR = 'cursor';
const RESTORE_LOCK = 'restore_lock';
const MEMBERSHIP_RESET_LOCK = 'membership_reset_lock';

interface FirestoreCursorMetadata {
  currentCursor?: number;
}

export class FirestoreCanonicalDocumentCommitStore implements CanonicalDocumentCommitStore {
  constructor(private readonly firestore: Firestore) {}

  async withTransaction<TPayload = unknown>(
    request: CanonicalDocumentCommitRequest,
    decide: CanonicalDocumentCommitDecider<TPayload>
  ): Promise<PushDocumentsResult<TPayload>> {
    return runTransaction(this.firestore, async transaction => {
      const restoreLockSnapshot = await transaction.get(
        operationLockRef(this.firestore, request.datasetId, 'restore')
      );
      const membershipResetLockSnapshot = await transaction.get(
        operationLockRef(this.firestore, request.datasetId, 'membership-reset')
      );
      const deviceSnapshot = await transaction.get(
        deviceRef(this.firestore, request.datasetId, request.deviceId)
      );
      const cursorSnapshot = await transaction.get(cursorRef(this.firestore, request.datasetId));
      const documentReferences = request.targets.map(target =>
        canonicalDocumentRef(
          this.firestore,
          request.datasetId,
          target.documentType,
          target.documentId
        )
      );
      const existingDocuments: Array<CanonicalSyncDocument<TPayload> | undefined> = [];

      for (const documentReference of documentReferences) {
        const snapshot = await transaction.get(documentReference);
        existingDocuments.push(
          snapshot.data() as CanonicalSyncDocument<TPayload> | undefined
        );
      }

      const cursorMetadata = cursorSnapshot.data() as FirestoreCursorMetadata | undefined;
      const plan = decide({
        activeDatasetMutation: restoreLockSnapshot.exists()
          ? 'restore'
          : membershipResetLockSnapshot.exists()
            ? 'membership-reset'
            : undefined,
        device: deviceSnapshot.data() as JoinedDeviceIdentity | undefined,
        cursor: cursorMetadata?.currentCursor ?? 0,
        existingDocuments,
      });

      for (const document of plan.documentsToWrite) {
        transaction.set(
          canonicalDocumentRef(
            this.firestore,
            request.datasetId,
            document.documentType,
            document.documentId
          ),
          document
        );
      }
      for (const change of plan.changesToAppend) {
        transaction.set(changeRef(this.firestore, request.datasetId, change.cursor), change);
      }
      transaction.set(cursorRef(this.firestore, request.datasetId), {
        currentCursor: plan.nextCursor,
      });

      return plan.result;
    });
  }
}

function datasetRef(firestore: Firestore, datasetId: string) {
  return doc(firestore, DATASETS, datasetId);
}

function cursorRef(firestore: Firestore, datasetId: string) {
  return doc(datasetRef(firestore, datasetId), METADATA, CURSOR);
}

function operationLockRef(
  firestore: Firestore,
  datasetId: string,
  kind: DatasetMutationLock
) {
  return doc(
    datasetRef(firestore, datasetId),
    METADATA,
    kind === 'restore' ? RESTORE_LOCK : MEMBERSHIP_RESET_LOCK
  );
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

function deviceRef(firestore: Firestore, datasetId: string, deviceId: string) {
  return doc(datasetRef(firestore, datasetId), DEVICES, deviceId);
}
