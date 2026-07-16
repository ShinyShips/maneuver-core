import {
  doc,
  runTransaction,
  writeBatch,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
} from 'firebase/firestore';
import type { CleanupCapabilityProjection } from '../datasetOverview';
import type {
  CleanupAuthorityProvisioningRequest,
  CleanupProtocolStore,
  CleanupProtocolTransactionDecider,
  CleanupProtocolTransactionRequest,
  DatasetMutationLock,
  StoredCleanupCredential,
} from '../officialSyncProtocol';
import type {
  CanonicalSyncDocument,
  CleanupDatasetEventRecord,
  DeviceRevocationDatasetEventRecord,
  JoinedDeviceIdentity,
  TeamDataset,
} from '../types';

const DATASETS = 'datasets';
const DOCUMENTS = 'documents';
const CHANGES = 'document_changes';
const DEVICES = 'devices';
const CLEANUP_CREDENTIALS = 'cleanup_credentials';
const CLEANUP_AUTHORITY_CLAIMS = 'cleanup_authority_claims';
const PUBLIC_CLEANUP_DEVICES = 'public_cleanup_devices';
const EVENTS = 'dataset_events';
const SHARED_CLEANUP_EVENTS = 'shared_cleanup_events';
const SHARED_DEVICE_REVOCATION_EVENTS = 'shared_device_revocation_events';
const METADATA = 'metadata';
const CURSOR = 'cursor';
const RESTORE_LOCK = 'restore_lock';
const MEMBERSHIP_RESET_LOCK = 'membership_reset_lock';

interface FirestoreCursorMetadata {
  currentCursor?: number;
}

export class FirestoreCleanupProtocolStore implements CleanupProtocolStore {
  constructor(private readonly firestore: Firestore) {}

  async createCredential(credential: StoredCleanupCredential): Promise<void> {
    await runTransaction(this.firestore, async transaction => {
      const datasetSnapshot = await transaction.get(
        datasetRef(this.firestore, credential.datasetId)
      );
      const activeMutation = await readActiveDatasetMutation(
        transaction,
        this.firestore,
        credential.datasetId
      );
      assertDatasetAvailable(datasetSnapshot.data() as TeamDataset | undefined, credential.datasetId);
      assertNoActiveDatasetMutation(activeMutation, credential.datasetId);
      transaction.set(
        cleanupCredentialRef(this.firestore, credential.datasetId, credential.credentialId),
        credential
      );
    });
  }

  async provisionAuthority(request: CleanupAuthorityProvisioningRequest): Promise<void> {
    // Cleanup credentials are deliberately unreadable to browser clients. The Official protocol
    // owns the provisioning workflow; Firestore rules validate the secret and authoritative
    // expiry atomically when this storage adapter writes the private claim and public projection.
    await runTransaction(this.firestore, async transaction => {
      const deviceSnapshot = await transaction.get(
        deviceRef(this.firestore, request.datasetId, request.deviceId)
      );
      const activeMutation = await readActiveDatasetMutation(
        transaction,
        this.firestore,
        request.datasetId
      );
      assertNoActiveDatasetMutation(activeMutation, request.datasetId);
      const device = deviceSnapshot.data() as JoinedDeviceIdentity | undefined;
      if (!device) {
        throw new Error(`Remote sync device is not joined to dataset ${request.datasetId}.`);
      }
      if (device.revokedAt !== undefined) {
        throw new Error(`Remote sync device has been revoked for dataset ${request.datasetId}.`);
      }
      transaction.set(
        cleanupAuthorityClaimRef(this.firestore, request.datasetId, request.deviceId),
        request.claim
      );
      transaction.set(
        publicCleanupDeviceRef(this.firestore, request.datasetId, request.deviceId),
        request.capability
      );
    });
  }

  async deprovisionAuthority(datasetId: string, deviceId: string): Promise<void> {
    const batch = writeBatch(this.firestore);
    batch.delete(cleanupAuthorityClaimRef(this.firestore, datasetId, deviceId));
    batch.delete(publicCleanupDeviceRef(this.firestore, datasetId, deviceId));
    await batch.commit();
  }

  async withTransaction<TResult>(
    request: CleanupProtocolTransactionRequest,
    decide: CleanupProtocolTransactionDecider<TResult>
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
              deviceRef(this.firestore, request.datasetId, request.authorizationDeviceId)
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
      const targetDeviceSnapshot =
        request.targetDeviceId === undefined
          ? undefined
          : await transaction.get(
              deviceRef(this.firestore, request.datasetId, request.targetDeviceId)
            );
      const cursorSnapshot = await transaction.get(
        cursorRef(this.firestore, request.datasetId)
      );
      const candidateSnapshots: DocumentSnapshot[] = [];
      for (const target of request.targets ?? []) {
        candidateSnapshots.push(
          await transaction.get(
            canonicalDocumentRef(
              this.firestore,
              request.datasetId,
              target.documentType,
              target.documentId
            )
          )
        );
      }

      const plan = decide({
        ...(activeDatasetMutation === undefined ? {} : { activeDatasetMutation }),
        ...(authorizationDeviceSnapshot?.exists()
          ? {
              authorizationDevice:
                authorizationDeviceSnapshot.data() as JoinedDeviceIdentity,
            }
          : {}),
        ...(authorizationCapabilitySnapshot?.exists()
          ? {
              authorizationCapability:
                authorizationCapabilitySnapshot.data() as CleanupCapabilityProjection,
            }
          : {}),
        ...(targetDeviceSnapshot?.exists()
          ? { targetDevice: targetDeviceSnapshot.data() as JoinedDeviceIdentity }
          : {}),
        currentCursor:
          (cursorSnapshot.data() as FirestoreCursorMetadata | undefined)?.currentCursor ?? 0,
        candidates: (request.targets ?? []).map((target, index) => ({
          target,
          document: candidateSnapshots[index]?.data() as CanonicalSyncDocument | undefined,
        })),
      });

      for (const device of plan.devicesToWrite) {
        transaction.set(
          deviceRef(this.firestore, request.datasetId, device.deviceId),
          device
        );
      }
      for (const deviceId of plan.cleanupAuthorityDeviceIdsToClear) {
        transaction.delete(
          cleanupAuthorityClaimRef(this.firestore, request.datasetId, deviceId)
        );
        transaction.delete(
          publicCleanupDeviceRef(this.firestore, request.datasetId, deviceId)
        );
      }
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
        transaction.set(
          changeRef(this.firestore, request.datasetId, change.cursor),
          change
        );
      }
      if (plan.nextCursor !== undefined) {
        transaction.set(cursorRef(this.firestore, request.datasetId), {
          currentCursor: plan.nextCursor,
        });
      }
      if (plan.event) {
        writeDestructiveEvent(transaction, this.firestore, request.datasetId, plan.event);
      }
      return plan.result;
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

function assertNoActiveDatasetMutation(
  mutation: DatasetMutationLock | undefined,
  datasetId: string
): void {
  if (!mutation) return;
  throw new Error(
    `Remote sync dataset ${datasetId} has a ${mutation === 'restore' ? 'recovery action' : 'membership reset'} running.`
  );
}

function writeDestructiveEvent(
  transaction: Transaction,
  firestore: Firestore,
  datasetId: string,
  event: CleanupDatasetEventRecord | DeviceRevocationDatasetEventRecord
): void {
  transaction.set(datasetEventRef(firestore, datasetId, event.eventId), event);
  transaction.set(
    event.eventType === 'cleanup'
      ? sharedCleanupEventRef(firestore, datasetId, event.eventId)
      : sharedDeviceRevocationEventRef(firestore, datasetId, event.eventId),
    event
  );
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

function cleanupCredentialRef(firestore: Firestore, datasetId: string, credentialId: string) {
  return doc(datasetRef(firestore, datasetId), CLEANUP_CREDENTIALS, credentialId);
}

function cleanupAuthorityClaimRef(firestore: Firestore, datasetId: string, deviceId: string) {
  return doc(datasetRef(firestore, datasetId), CLEANUP_AUTHORITY_CLAIMS, deviceId);
}

function publicCleanupDeviceRef(firestore: Firestore, datasetId: string, deviceId: string) {
  return doc(datasetRef(firestore, datasetId), PUBLIC_CLEANUP_DEVICES, deviceId);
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

function sharedCleanupEventRef(firestore: Firestore, datasetId: string, eventId: string) {
  return doc(datasetRef(firestore, datasetId), SHARED_CLEANUP_EVENTS, eventId);
}

function sharedDeviceRevocationEventRef(
  firestore: Firestore,
  datasetId: string,
  eventId: string
) {
  return doc(
    datasetRef(firestore, datasetId),
    SHARED_DEVICE_REVOCATION_EVENTS,
    eventId
  );
}
