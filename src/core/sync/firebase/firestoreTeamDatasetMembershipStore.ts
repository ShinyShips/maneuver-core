import {
  runTransaction,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type {
  StoredJoinCredential,
  TeamDatasetMembershipDecider,
  TeamDatasetMembershipStore,
  TeamDatasetMembershipTransactionRequest,
} from '../officialSyncProtocol';
import type { JoinedDeviceIdentity, TeamDataset } from '../types';
import {
  createFirebaseCredentialSecret,
  hashFirebaseCredentialSecret,
} from './firebaseCredentialSecurity';
import {
  cleanupAuthorityClaimRef,
  credentialRef,
  cursorRef,
  datasetRef,
  deviceRef,
  publicCleanupDeviceRef,
  type FirestorePrivateCredentialRecord,
} from './firestoreDatasetContext';

export class FirestoreTeamDatasetMembershipStore implements TeamDatasetMembershipStore {
  constructor(private readonly firestore: Firestore) {}

  async createDataset(dataset: TeamDataset): Promise<void> {
    const batch = writeBatch(this.firestore);
    batch.set(datasetRef(this.firestore, dataset.datasetId), dataset);
    batch.set(cursorRef(this.firestore, dataset.datasetId), { currentCursor: 0 });
    await batch.commit();
  }

  async withTransaction<TResult>(
    request: TeamDatasetMembershipTransactionRequest,
    decide: TeamDatasetMembershipDecider<TResult>
  ): Promise<TResult> {
    return runTransaction(this.firestore, async transaction => {
      const datasetSnapshot = await transaction.get(datasetRef(this.firestore, request.datasetId));
      const credentialSnapshots = [];
      for (const credentialId of request.credentialIds ?? []) {
        credentialSnapshots.push(
          await transaction.get(credentialRef(this.firestore, request.datasetId, credentialId))
        );
      }
      const deviceSnapshots = [];
      for (const deviceId of request.deviceIds ?? []) {
        deviceSnapshots.push(
          await transaction.get(deviceRef(this.firestore, request.datasetId, deviceId))
        );
      }

      const plan = decide({
        dataset: datasetSnapshot.data() as TeamDataset | undefined,
        credentials: new Map(
          credentialSnapshots
            .filter(snapshot => snapshot.exists())
            .map(snapshot => {
              const credential = snapshot.data() as StoredJoinCredential;
              return [credential.credentialId, credential] as const;
            })
        ),
        devices: new Map(
          deviceSnapshots
            .filter(snapshot => snapshot.exists())
            .map(snapshot => {
              const device = snapshot.data() as JoinedDeviceIdentity;
              return [device.deviceId, device] as const;
            })
        ),
      });

      const credentialsToWrite = await Promise.all(
        plan.credentialsToWrite.map(normalizeJoinCredentialForFirestore)
      );

      for (const credential of credentialsToWrite) {
        transaction.set(
          credentialRef(this.firestore, request.datasetId, credential.credentialId),
          credential
        );
      }
      for (const device of plan.devicesToWrite) {
        transaction.set(deviceRef(this.firestore, request.datasetId, device.deviceId), device);
      }
      for (const deviceId of plan.cleanupAuthorityDeviceIdsToClear) {
        transaction.delete(cleanupAuthorityClaimRef(this.firestore, request.datasetId, deviceId));
        transaction.delete(publicCleanupDeviceRef(this.firestore, request.datasetId, deviceId));
      }

      return plan.result;
    });
  }
}

async function normalizeJoinCredentialForFirestore(
  credential: StoredJoinCredential
): Promise<FirestorePrivateCredentialRecord> {
  const persisted = credential as StoredJoinCredential & Partial<FirestorePrivateCredentialRecord>;
  if (persisted.secretHash && !persisted.secret) {
    return {
      datasetId: persisted.datasetId,
      credentialId: persisted.credentialId,
      credentialKind: 'join',
      secretHash: persisted.secretHash,
      createdAt: persisted.createdAt,
      createdByUid: persisted.createdByUid ?? persisted.createdByDeviceId,
      ...(persisted.expiresAt === undefined ? {} : { expiresAt: persisted.expiresAt }),
      ...(persisted.revokedAt === undefined ? {} : { revokedAt: persisted.revokedAt }),
    };
  }

  const secret = createFirebaseCredentialSecret();
  credential.secret = secret;

  return {
    datasetId: credential.datasetId,
    credentialId: credential.credentialId,
    credentialKind: 'join',
    secretHash: await hashFirebaseCredentialSecret(secret),
    createdAt: credential.createdAt,
    createdByUid: credential.createdByDeviceId,
    ...(credential.expiresAt === undefined ? {} : { expiresAt: credential.expiresAt }),
    ...(credential.revokedAt === undefined ? {} : { revokedAt: credential.revokedAt }),
  };
}
