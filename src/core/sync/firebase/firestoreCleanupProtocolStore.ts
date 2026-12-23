import {
  runTransaction,
  writeBatch,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
} from 'firebase/firestore';
import type { Auth } from 'firebase/auth';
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
} from '../types';
import { hashFirebaseCredentialSecret } from './firebaseCredentialSecurity';
import {
  canonicalDocumentRef,
  changeRef,
  cleanupAuthorityClaimRef,
  cleanupCredentialRef,
  activeVersion,
  cursorRecord,
  cursorRef,
  datasetEventRef,
  datasetRef,
  deviceRef,
  fromFirestoreCanonicalDocument,
  publicCleanupDeviceRef,
  readActiveDatasetMutation,
  readCurrentCursor,
  ownerAuthorization,
  readJoinedCleanupAuthorization,
  requireDatasetSnapshot,
  sharedCleanupEventRef,
  sharedDeviceRevocationEventRef,
  toFirestoreCanonicalChange,
  toFirestoreCanonicalDocument,
  type FirestorePrivateCredentialRecord,
} from './firestoreDatasetContext';

export class FirestoreCleanupProtocolStore implements CleanupProtocolStore {
  constructor(
    private readonly firestore: Firestore,
    private readonly auth: Auth
  ) {}

  async createCredential(credential: StoredCleanupCredential): Promise<void> {
    await this.auth.authStateReady();
    const operator = this.auth.currentUser;
    if (!operator || operator.isAnonymous) {
      throw new Error('Cleanup credential creation requires a non-anonymous Firebase operator.');
    }
    const storedCredential: FirestorePrivateCredentialRecord = {
      datasetId: credential.datasetId,
      credentialId: credential.credentialId,
      credentialKind: 'cleanup',
      secretHash: await hashFirebaseCredentialSecret(credential.secret),
      createdAt: credential.createdAt,
      createdByUid: operator.uid,
      ...(credential.expiresAt === undefined ? {} : { expiresAt: credential.expiresAt }),
      ...(credential.revokedAt === undefined ? {} : { revokedAt: credential.revokedAt }),
    };
    await runTransaction(this.firestore, async transaction => {
      const datasetSnapshot = await transaction.get(
        datasetRef(this.firestore, credential.datasetId)
      );
      const activeMutation = await readActiveDatasetMutation(
        transaction,
        this.firestore,
        credential.datasetId
      );
      requireDatasetSnapshot(datasetSnapshot, credential.datasetId);
      assertNoActiveDatasetMutation(activeMutation, credential.datasetId);
      transaction.set(
        cleanupCredentialRef(this.firestore, credential.datasetId, credential.credentialId),
        storedCredential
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
      const datasetSnapshot = await transaction.get(datasetRef(this.firestore, request.datasetId));
      const activeDatasetMutation = await readActiveDatasetMutation(
        transaction,
        this.firestore,
        request.datasetId
      );
      requireDatasetSnapshot(datasetSnapshot, request.datasetId);

      const authorization =
        ownerAuthorization(
          datasetSnapshot,
          this.auth.currentUser?.uid,
          request.authorizationDeviceId
        ) ??
        (await readJoinedCleanupAuthorization(
          transaction,
          this.firestore,
          request.datasetId,
          request.authorizationDeviceId
        ));
      const targetDeviceSnapshot =
        request.targetDeviceId === undefined
          ? undefined
          : await transaction.get(
              deviceRef(this.firestore, request.datasetId, request.targetDeviceId)
            );
      const cursorSnapshot = await transaction.get(cursorRef(this.firestore, request.datasetId));
      const version = activeVersion(cursorSnapshot);
      const candidateSnapshots: DocumentSnapshot[] = [];
      for (const target of request.targets ?? []) {
        candidateSnapshots.push(
          await transaction.get(
            canonicalDocumentRef(
              this.firestore,
              request.datasetId,
              target.documentType,
              target.documentId,
              version
            )
          )
        );
      }

      const plan = decide({
        ...(activeDatasetMutation === undefined ? {} : { activeDatasetMutation }),
        ...(authorization.authorizationDevice === undefined
          ? {}
          : { authorizationDevice: authorization.authorizationDevice }),
        ...(authorization.authorizationCapability === undefined
          ? {}
          : { authorizationCapability: authorization.authorizationCapability }),
        ...(targetDeviceSnapshot?.exists()
          ? { targetDevice: targetDeviceSnapshot.data() as JoinedDeviceIdentity }
          : {}),
        currentCursor: readCurrentCursor(cursorSnapshot),
        candidates: (request.targets ?? []).map((target, index) => ({
          target,
          document: candidateSnapshots[index]?.exists()
            ? fromFirestoreCanonicalDocument(
                candidateSnapshots[index]!.data() as CanonicalSyncDocument
              )
            : undefined,
        })),
      });

      for (const device of plan.devicesToWrite) {
        const revocationEventId =
          plan.event?.eventType === 'device-revocation' &&
          plan.event.targetDeviceId === device.deviceId
            ? plan.event.eventId
            : undefined;
        transaction.set(deviceRef(this.firestore, request.datasetId, device.deviceId), {
          ...device,
          ...(revocationEventId === undefined ? {} : { revocationEventId }),
        });
      }
      for (const deviceId of plan.cleanupAuthorityDeviceIdsToClear) {
        transaction.delete(cleanupAuthorityClaimRef(this.firestore, request.datasetId, deviceId));
        transaction.delete(publicCleanupDeviceRef(this.firestore, request.datasetId, deviceId));
      }
      const changeCursorByDocument = new Map(
        plan.changesToAppend.map(change => [
          `${change.documentType}:${change.documentId}`,
          change.cursor,
        ])
      );
      for (const document of plan.documentsToWrite) {
        const lastChangeCursor = changeCursorByDocument.get(
          `${document.documentType}:${document.documentId}`
        );
        if (lastChangeCursor === undefined) {
          throw new Error(
            `Canonical cleanup write ${document.documentType}:${document.documentId} is missing its change publication.`
          );
        }
        transaction.set(
          canonicalDocumentRef(
            this.firestore,
            request.datasetId,
            document.documentType,
            document.documentId,
            version
          ),
          toFirestoreCanonicalDocument(document, lastChangeCursor)
        );
      }
      for (const change of plan.changesToAppend) {
        transaction.set(
          changeRef(this.firestore, request.datasetId, change.cursor, version),
          toFirestoreCanonicalChange(change)
        );
      }
      if (plan.nextCursor !== undefined) {
        transaction.set(
          cursorRef(this.firestore, request.datasetId),
          cursorRecord(plan.nextCursor, version),
          { merge: true }
        );
      }
      if (plan.event) {
        writeDestructiveEvent(transaction, this.firestore, request.datasetId, plan.event);
      }
      return plan.result;
    });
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
