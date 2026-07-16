import {
  collection,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
} from 'firebase/firestore';
import type { CleanupCapabilityProjection } from '../datasetOverview';
import type {
  DatasetMutationLock,
  RejoinRecoveryAuthorizer,
  RejoinRecoveryAuthorizationSnapshot,
  RejoinRecoveryBatchRequest,
  RejoinRecoveryBatchSnapshot,
  RejoinRecoveryBatchesSnapshot,
  RejoinRecoveryProtocolMutation,
  RejoinRecoveryProtocolStore,
  RejoinRecoverySubmissionRequest,
  RejoinRecoverySubmissionSnapshot,
  RejoinRecoverySubmittedBatchRequest,
  RejoinRecoverySubmittedBatchSnapshot,
} from '../officialSyncProtocol';
import type {
  CanonicalSyncDocument,
  JoinedDeviceIdentity,
  RejoinRecoveryBatch,
  TeamDataset,
} from '../types';

const DATASETS = 'datasets';
const DOCUMENTS = 'documents';
const CHANGES = 'document_changes';
const DEVICES = 'devices';
const PUBLIC_CLEANUP_DEVICES = 'public_cleanup_devices';
const REJOIN_RECOVERY_BATCHES = 'rejoin_recovery_batches';
const METADATA = 'metadata';
const CURSOR = 'cursor';
const RESTORE_LOCK = 'restore_lock';
const MEMBERSHIP_RESET_LOCK = 'membership_reset_lock';

interface FirestoreCursorMetadata {
  currentCursor?: number;
}

function createAuthorizationSnapshot(
  authorizationDeviceSnapshot: DocumentSnapshot | undefined,
  authorizationCapabilitySnapshot: DocumentSnapshot | undefined,
  activeDatasetMutation?: DatasetMutationLock
): RejoinRecoveryAuthorizationSnapshot {
  return {
    ...(activeDatasetMutation === undefined ? {} : { activeDatasetMutation }),
    ...(authorizationDeviceSnapshot?.exists()
      ? { authorizationDevice: authorizationDeviceSnapshot.data() as JoinedDeviceIdentity }
      : {}),
    ...(authorizationCapabilitySnapshot?.exists()
      ? {
          authorizationCapability:
            authorizationCapabilitySnapshot.data() as CleanupCapabilityProjection,
        }
      : {}),
  };
}

export class FirestoreRejoinRecoveryProtocolStore
  implements RejoinRecoveryProtocolStore
{
  constructor(private readonly firestore: Firestore) {}

  async withSubmissionTransaction<TResult>(
    request: RejoinRecoverySubmissionRequest,
    decide: (
      snapshot: RejoinRecoverySubmissionSnapshot
    ) => RejoinRecoveryProtocolMutation<TResult>
  ): Promise<TResult> {
    return runTransaction(this.firestore, async transaction => {
      const activeDatasetMutation = await readActiveDatasetMutation(
        transaction,
        this.firestore,
        request.datasetId
      );
      const submittingDeviceSnapshot = await transaction.get(
        deviceRef(this.firestore, request.datasetId, request.submittingDeviceId)
      );
      const revokedDeviceSnapshot = await transaction.get(
        deviceRef(this.firestore, request.datasetId, request.revokedDeviceId)
      );
      const mutation = decide({
        ...(activeDatasetMutation === undefined ? {} : { activeDatasetMutation }),
        ...(submittingDeviceSnapshot.exists()
          ? { submittingDevice: submittingDeviceSnapshot.data() as JoinedDeviceIdentity }
          : {}),
        ...(revokedDeviceSnapshot.exists()
          ? { revokedDevice: revokedDeviceSnapshot.data() as JoinedDeviceIdentity }
          : {}),
      });
      applyMutation(transaction, this.firestore, request.datasetId, mutation);
      return mutation.result;
    });
  }

  async readBatches(
    datasetId: string,
    authorizationDeviceId: string | undefined,
    authorize: RejoinRecoveryAuthorizer
  ): Promise<RejoinRecoveryBatchesSnapshot> {
    const [datasetSnapshot, authorizationDeviceSnapshot, authorizationCapabilitySnapshot] =
      await Promise.all([
        getDoc(datasetRef(this.firestore, datasetId)),
        authorizationDeviceId === undefined
          ? Promise.resolve(undefined)
          : getDoc(deviceRef(this.firestore, datasetId, authorizationDeviceId)),
        authorizationDeviceId === undefined
          ? Promise.resolve(undefined)
          : getDoc(publicCleanupDeviceRef(this.firestore, datasetId, authorizationDeviceId)),
      ]);
    assertDatasetAvailable(datasetSnapshot.data() as TeamDataset | undefined, datasetId);
    const authorization = createAuthorizationSnapshot(
      authorizationDeviceSnapshot,
      authorizationCapabilitySnapshot
    );
    authorize(authorization);
    const batches = await getDocs(
      collection(datasetRef(this.firestore, datasetId), REJOIN_RECOVERY_BATCHES)
    );
    return {
      ...authorization,
      batches: batches.docs.map(snapshot => snapshot.data() as RejoinRecoveryBatch),
    };
  }

  async readBatch<TPayload = unknown>(
    request: RejoinRecoveryBatchRequest,
    authorize: RejoinRecoveryAuthorizer
  ): Promise<RejoinRecoveryBatchSnapshot<TPayload>> {
    const [datasetSnapshot, authorizationDeviceSnapshot, authorizationCapabilitySnapshot] =
      await Promise.all([
        getDoc(datasetRef(this.firestore, request.datasetId)),
        request.authorizationDeviceId === undefined
          ? Promise.resolve(undefined)
          : getDoc(
              deviceRef(
                this.firestore,
                request.datasetId,
                request.authorizationDeviceId
              )
            ),
        request.authorizationDeviceId === undefined
          ? Promise.resolve(undefined)
          : getDoc(
              publicCleanupDeviceRef(
                this.firestore,
                request.datasetId,
                request.authorizationDeviceId
              )
            ),
      ]);
    assertDatasetAvailable(
      datasetSnapshot.data() as TeamDataset | undefined,
      request.datasetId
    );
    const authorization = createAuthorizationSnapshot(
      authorizationDeviceSnapshot,
      authorizationCapabilitySnapshot
    );
    authorize(authorization);
    const batchSnapshot = await getDoc(
      rejoinRecoveryBatchRef(this.firestore, request.datasetId, request.batchId)
    );
    const batch = batchSnapshot.data() as RejoinRecoveryBatch<TPayload> | undefined;
    const [cursorSnapshot, ...existingSnapshots] = await Promise.all([
      getDoc(cursorRef(this.firestore, request.datasetId)),
      ...(batch?.entries.map(entry =>
        getDoc(
          canonicalDocumentRef(
            this.firestore,
            request.datasetId,
            entry.document.documentType,
            entry.document.documentId
          )
        )
      ) ?? []),
    ]);
    return {
      ...authorization,
      ...(batch === undefined ? {} : { batch }),
      existingDocuments: existingSnapshots.map(
        snapshot => snapshot.data() as CanonicalSyncDocument<TPayload> | undefined
      ),
      currentCursor:
        (cursorSnapshot.data() as FirestoreCursorMetadata | undefined)?.currentCursor ?? 0,
    };
  }

  async readSubmittedBatch<TPayload = unknown>(
    request: RejoinRecoverySubmittedBatchRequest
  ): Promise<RejoinRecoverySubmittedBatchSnapshot<TPayload>> {
    const [datasetSnapshot, submittingDeviceSnapshot, batchSnapshot] = await Promise.all([
      getDoc(datasetRef(this.firestore, request.datasetId)),
      getDoc(deviceRef(this.firestore, request.datasetId, request.submittingDeviceId)),
      getDoc(rejoinRecoveryBatchRef(this.firestore, request.datasetId, request.batchId)),
    ]);
    assertDatasetAvailable(
      datasetSnapshot.data() as TeamDataset | undefined,
      request.datasetId
    );
    return {
      ...(submittingDeviceSnapshot.exists()
        ? { submittingDevice: submittingDeviceSnapshot.data() as JoinedDeviceIdentity }
        : {}),
      ...(batchSnapshot.exists()
        ? { batch: batchSnapshot.data() as RejoinRecoveryBatch<TPayload> }
        : {}),
    };
  }

  async withBatchTransaction<TResult>(
    request: RejoinRecoveryBatchRequest,
    authorize: RejoinRecoveryAuthorizer,
    decide: (
      snapshot: RejoinRecoveryBatchSnapshot
    ) => RejoinRecoveryProtocolMutation<TResult>
  ): Promise<TResult> {
    return runTransaction(this.firestore, async transaction => {
      const datasetSnapshot = await transaction.get(
        datasetRef(this.firestore, request.datasetId)
      );
      const activeDatasetMutation = await readActiveDatasetMutation(
        transaction,
        this.firestore,
        request.datasetId
      );
      assertDatasetAvailable(
        datasetSnapshot.data() as TeamDataset | undefined,
        request.datasetId
      );
      const authorizationDeviceSnapshot =
        request.authorizationDeviceId === undefined
          ? undefined
          : await transaction.get(
              deviceRef(
                this.firestore,
                request.datasetId,
                request.authorizationDeviceId
              )
            );
      const authorizationCapabilitySnapshot =
        request.authorizationDeviceId === undefined
          ? undefined
          : await transaction.get(
              publicCleanupDeviceRef(
                this.firestore,
                request.datasetId,
                request.authorizationDeviceId
              )
            );
      const authorization = createAuthorizationSnapshot(
        authorizationDeviceSnapshot,
        authorizationCapabilitySnapshot,
        activeDatasetMutation
      );
      authorize(authorization);
      const batchSnapshot = await transaction.get(
        rejoinRecoveryBatchRef(this.firestore, request.datasetId, request.batchId)
      );
      const batch = batchSnapshot.data() as RejoinRecoveryBatch | undefined;
      const existingSnapshots = [];
      for (const entry of batch?.entries ?? []) {
        existingSnapshots.push(
          await transaction.get(
            canonicalDocumentRef(
              this.firestore,
              request.datasetId,
              entry.document.documentType,
              entry.document.documentId
            )
          )
        );
      }
      const cursorSnapshot = await transaction.get(
        cursorRef(this.firestore, request.datasetId)
      );
      const mutation = decide({
        ...authorization,
        ...(batch === undefined ? {} : { batch }),
        existingDocuments: existingSnapshots.map(
          snapshot => snapshot.data() as CanonicalSyncDocument | undefined
        ),
        currentCursor:
          (cursorSnapshot.data() as FirestoreCursorMetadata | undefined)?.currentCursor ?? 0,
      });
      applyMutation(transaction, this.firestore, request.datasetId, mutation);
      return mutation.result;
    });
  }
}

function applyMutation<TResult>(
  transaction: Transaction,
  firestore: Firestore,
  datasetId: string,
  mutation: RejoinRecoveryProtocolMutation<TResult>
): void {
  if (mutation.batchToWrite) {
    transaction.set(
      rejoinRecoveryBatchRef(firestore, datasetId, mutation.batchToWrite.batchId),
      mutation.batchToWrite
    );
  }
  for (const document of mutation.documentsToWrite) {
    transaction.set(
      canonicalDocumentRef(
        firestore,
        datasetId,
        document.documentType,
        document.documentId
      ),
      document
    );
  }
  for (const change of mutation.changesToAppend) {
    transaction.set(changeRef(firestore, datasetId, change.cursor), change);
  }
  if (mutation.nextCursor !== undefined) {
    transaction.set(cursorRef(firestore, datasetId), {
      currentCursor: mutation.nextCursor,
    });
  }
}

async function readActiveDatasetMutation(
  transaction: Transaction,
  firestore: Firestore,
  datasetId: string
): Promise<DatasetMutationLock | undefined> {
  const restoreLockSnapshot = await transaction.get(
    operationLockRef(firestore, datasetId, 'restore')
  );
  const membershipResetLockSnapshot = await transaction.get(
    operationLockRef(firestore, datasetId, 'membership-reset')
  );
  return restoreLockSnapshot.exists()
    ? 'restore'
    : membershipResetLockSnapshot.exists()
      ? 'membership-reset'
      : undefined;
}

function assertDatasetAvailable(dataset: TeamDataset | undefined, datasetId: string): void {
  if (!dataset) {
    throw new Error(`Remote sync dataset not found: ${datasetId}`);
  }
}

function datasetRef(firestore: Firestore, datasetId: string) {
  return doc(firestore, DATASETS, datasetId);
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

function cursorRef(firestore: Firestore, datasetId: string) {
  return doc(datasetRef(firestore, datasetId), METADATA, CURSOR);
}

function deviceRef(firestore: Firestore, datasetId: string, deviceId: string) {
  return doc(datasetRef(firestore, datasetId), DEVICES, deviceId);
}

function publicCleanupDeviceRef(firestore: Firestore, datasetId: string, deviceId: string) {
  return doc(datasetRef(firestore, datasetId), PUBLIC_CLEANUP_DEVICES, deviceId);
}

function rejoinRecoveryBatchRef(firestore: Firestore, datasetId: string, batchId: string) {
  return doc(datasetRef(firestore, datasetId), REJOIN_RECOVERY_BATCHES, batchId);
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
