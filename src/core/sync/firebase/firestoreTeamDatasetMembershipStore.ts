import {
  getDocs,
  getDoc,
  runTransaction,
  writeBatch,
  type Firestore,
  type Transaction,
} from 'firebase/firestore';
import type {
  StoredJoinCredential,
  TeamDatasetMembershipDecider,
  TeamDatasetMembershipMutation,
  TeamDatasetMembershipStore,
  TeamDatasetMembershipTransactionRequest,
} from '../officialSyncProtocol';
import type { DatasetEventRecord, JoinedDeviceIdentity, TeamDataset } from '../types';
import {
  createFirebaseCredentialSecret,
  hashFirebaseCredentialSecret,
} from './firebaseCredentialSecurity';
import {
  cleanupAuthorityClaimRef,
  accessRef,
  accessEpoch,
  credentialRef,
  credentialsCollection,
  cursorRef,
  datasetRef,
  datasetEventRef,
  deviceRef,
  ownerInviteRef,
  devicesCollection,
  publicCleanupDeviceRef,
  readActiveDatasetMutation,
  type FirestorePrivateCredentialRecord,
} from './firestoreDatasetContext';
import { FirestoreDatasetMutationOwnership } from './firestoreDatasetMutationOwnership';

const ADMIN_WRITES_PER_BATCH = 400;

interface FirestoreBatchOperationGroup {
  writeCount: number;
  apply(batch: Transaction): void;
}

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
      const activeDatasetMutation = await readActiveDatasetMutation(
        transaction,
        this.firestore,
        request.datasetId
      );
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
        ...(activeDatasetMutation === undefined ? {} : { activeDatasetMutation }),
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

  async withGlobalRejoinReset<TResult>(
    datasetId: string,
    decide: TeamDatasetMembershipDecider<TResult>
  ): Promise<TResult> {
    const ownership = await FirestoreDatasetMutationOwnership.acquire(
      this.firestore,
      datasetId,
      'membership-reset'
    );
    try {
      const [datasetSnapshot, deviceSnapshots, credentialSnapshots, marker] = await Promise.all([
        runTransaction(this.firestore, transaction =>
          transaction.get(datasetRef(this.firestore, datasetId))
        ),
        getDocs(devicesCollection(this.firestore, datasetId)),
        getDocs(credentialsCollection(this.firestore, datasetId)),
        getDoc(accessRef(this.firestore, datasetId)),
      ]);
      const plan = decide({
        dataset: datasetSnapshot.data() as TeamDataset | undefined,
        credentials: new Map(
          credentialSnapshots.docs.map(snapshot => {
            const credential = snapshot.data() as StoredJoinCredential;
            return [credential.credentialId, credential] as const;
          })
        ),
        devices: new Map(
          deviceSnapshots.docs.map(snapshot => {
            const device = snapshot.data() as JoinedDeviceIdentity;
            return [device.deviceId, device] as const;
          })
        ),
      });

      const credentialsToWrite = await Promise.all(
        plan.credentialsToWrite.map(async key => {
          const record = await normalizeJoinCredentialForFirestore(key);
          if (record.revokedAt === undefined && accessEpoch(marker))
            record.accessEpoch = accessEpoch(marker);
          return record;
        })
      );
      await commitMembershipPlan(this.firestore, datasetId, plan, credentialsToWrite, ownership);
      return plan.result;
    } catch (error) {
      await ownership.finish(true);
      throw error;
    }
  }
}

async function commitMembershipPlan<TResult>(
  firestore: Firestore,
  datasetId: string,
  plan: TeamDatasetMembershipMutation<TResult>,
  credentialsToWrite: FirestorePrivateCredentialRecord[],
  ownership: FirestoreDatasetMutationOwnership
): Promise<void> {
  const deviceWrites = new Map(plan.devicesToWrite.map(device => [device.deviceId, device]));
  const operationGroups: FirestoreBatchOperationGroup[] = plan.cleanupAuthorityDeviceIdsToClear.map(
    deviceId => {
      const device = deviceWrites.get(deviceId);
      deviceWrites.delete(deviceId);
      return {
        writeCount: device ? 3 : 2,
        apply: batch => {
          if (device) {
            batch.set(deviceRef(firestore, datasetId, deviceId), device);
          }
          batch.delete(cleanupAuthorityClaimRef(firestore, datasetId, deviceId));
          batch.delete(publicCleanupDeviceRef(firestore, datasetId, deviceId));
        },
      };
    }
  );
  operationGroups.push(
    ...[...deviceWrites.values()].map(device => ({
      writeCount: 1,
      apply: (batch: Transaction) =>
        batch.set(deviceRef(firestore, datasetId, device.deviceId), device),
    })),
    ...credentialsToWrite.map((credential, index) => {
      const source = plan.credentialsToWrite[index]!;
      const replacement = credential.revokedAt === undefined && Boolean(source.secret);
      return {
        writeCount: replacement ? 2 : 1,
        apply: (batch: Transaction) => {
          batch.set(credentialRef(firestore, datasetId, credential.credentialId), credential);
          if (replacement) {
            batch.set(ownerInviteRef(firestore, datasetId), {
              credentialId: credential.credentialId,
              secret: source.secret,
              eventKeys: [],
            });
          }
        },
      };
    })
  );
  if (plan.event) {
    const event: DatasetEventRecord = plan.event;
    operationGroups.push({
      writeCount: 1,
      apply: batch => batch.set(datasetEventRef(firestore, datasetId, event.eventId), event),
    });
  }
  await commitFirestoreBatchOperationGroups(ownership, operationGroups);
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

async function commitFirestoreBatchOperationGroups(
  ownership: FirestoreDatasetMutationOwnership,
  operationGroups: FirestoreBatchOperationGroup[]
): Promise<void> {
  let pending: FirestoreBatchOperationGroup[] = [];
  let writeCount = 0;
  for (const operationGroup of operationGroups) {
    if (writeCount > 0 && writeCount + operationGroup.writeCount > ADMIN_WRITES_PER_BATCH) {
      const chunk = pending;
      await ownership.commit(transaction => {
        for (const group of chunk) group.apply(transaction);
      });
      pending = [];
      writeCount = 0;
    }
    pending.push(operationGroup);
    writeCount += operationGroup.writeCount;
  }
  await ownership.commit(transaction => {
    for (const group of pending) group.apply(transaction);
  }, true);
}
