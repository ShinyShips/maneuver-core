import {
  collection,
  doc,
  getDocs,
  runTransaction,
  writeBatch,
  type Firestore,
  type WriteBatch,
} from 'firebase/firestore';
import type {
  DatasetMutationLock,
  StoredJoinCredential,
  TeamDatasetMembershipDecider,
  TeamDatasetMembershipMutation,
  TeamDatasetMembershipStore,
  TeamDatasetMembershipTransactionRequest,
} from '../officialSyncProtocol';
import type { JoinedDeviceIdentity, TeamDataset } from '../types';

const DATASETS = 'datasets';
const DEVICES = 'devices';
const CREDENTIALS = 'credentials';
const CLEANUP_AUTHORITY_CLAIMS = 'cleanup_authority_claims';
const PUBLIC_CLEANUP_DEVICES = 'public_cleanup_devices';
const METADATA = 'metadata';
const CURSOR = 'cursor';
const RESTORE_LOCK = 'restore_lock';
const MEMBERSHIP_RESET_LOCK = 'membership_reset_lock';
const ADMIN_WRITES_PER_BATCH = 400;

interface FirestoreBatchOperationGroup {
  writeCount: number;
  apply(batch: WriteBatch): void;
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
      const datasetSnapshot = await transaction.get(
        datasetRef(this.firestore, request.datasetId)
      );
      const restoreLockSnapshot = await transaction.get(
        operationLockRef(this.firestore, request.datasetId, 'restore')
      );
      const membershipResetLockSnapshot = await transaction.get(
        operationLockRef(this.firestore, request.datasetId, 'membership-reset')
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
        activeDatasetMutation: restoreLockSnapshot.exists()
          ? 'restore'
          : membershipResetLockSnapshot.exists()
            ? 'membership-reset'
            : undefined,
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

      for (const credential of plan.credentialsToWrite) {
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
    const operationId = crypto.randomUUID();
    await this.acquireMembershipResetLock(datasetId, operationId);
    try {
      const [datasetSnapshot, deviceSnapshots, credentialSnapshots] = await Promise.all([
        runTransaction(this.firestore, transaction =>
          transaction.get(datasetRef(this.firestore, datasetId))
        ),
        getDocs(collection(datasetRef(this.firestore, datasetId), DEVICES)),
        getDocs(collection(datasetRef(this.firestore, datasetId), CREDENTIALS)),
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

      await commitMembershipPlan(this.firestore, datasetId, plan);
      await this.releaseMembershipResetLock(datasetId, operationId);
      return plan.result;
    } catch (error) {
      await this.markMembershipResetLockFailed(datasetId, operationId);
      throw error;
    }
  }

  private async acquireMembershipResetLock(datasetId: string, operationId: string): Promise<void> {
    await runTransaction(this.firestore, async transaction => {
      const membershipReference = operationLockRef(
        this.firestore,
        datasetId,
        'membership-reset'
      );
      const membershipSnapshot = await transaction.get(membershipReference);
      const restoreSnapshot = await transaction.get(
        operationLockRef(this.firestore, datasetId, 'restore')
      );
      if (membershipSnapshot.exists() && membershipSnapshot.data()?.status !== 'failed') {
        throw new Error(`Remote sync dataset ${datasetId} already has a membership reset running.`);
      }
      if (restoreSnapshot.exists()) {
        throw new Error(`Remote sync dataset ${datasetId} has a recovery action running.`);
      }
      transaction.set(membershipReference, {
        operationId,
        acquiredAt: Date.now(),
        status: 'active',
      });
    });
  }

  private async markMembershipResetLockFailed(
    datasetId: string,
    operationId: string
  ): Promise<void> {
    await runTransaction(this.firestore, async transaction => {
      const reference = operationLockRef(this.firestore, datasetId, 'membership-reset');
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

  private async releaseMembershipResetLock(
    datasetId: string,
    operationId: string
  ): Promise<void> {
    await runTransaction(this.firestore, async transaction => {
      const reference = operationLockRef(this.firestore, datasetId, 'membership-reset');
      const snapshot = await transaction.get(reference);
      if (snapshot.data()?.operationId === operationId) {
        transaction.delete(reference);
      }
    });
  }
}

async function commitMembershipPlan<TResult>(
  firestore: Firestore,
  datasetId: string,
  plan: TeamDatasetMembershipMutation<TResult>
): Promise<void> {
  const deviceWrites = new Map(plan.devicesToWrite.map(device => [device.deviceId, device]));
  const operationGroups: FirestoreBatchOperationGroup[] =
    plan.cleanupAuthorityDeviceIdsToClear.map(deviceId => ({
      writeCount: deviceWrites.has(deviceId) ? 3 : 2,
      apply: batch => {
        const device = deviceWrites.get(deviceId);
        if (device) {
          batch.set(deviceRef(firestore, datasetId, deviceId), device);
          deviceWrites.delete(deviceId);
        }
        batch.delete(cleanupAuthorityClaimRef(firestore, datasetId, deviceId));
        batch.delete(publicCleanupDeviceRef(firestore, datasetId, deviceId));
      },
    }));
  operationGroups.push(
    ...[...deviceWrites.values()].map(device => ({
      writeCount: 1,
      apply: (batch: WriteBatch) => batch.set(deviceRef(firestore, datasetId, device.deviceId), device),
    })),
    ...plan.credentialsToWrite.map(credential => ({
      writeCount: 1,
      apply: (batch: WriteBatch) =>
        batch.set(credentialRef(firestore, datasetId, credential.credentialId), credential),
    }))
  );
  await commitFirestoreBatchOperationGroups(firestore, operationGroups);
}

async function commitFirestoreBatchOperationGroups(
  firestore: Firestore,
  operationGroups: FirestoreBatchOperationGroup[]
): Promise<void> {
  let batch = writeBatch(firestore);
  let writeCount = 0;
  for (const operationGroup of operationGroups) {
    if (writeCount > 0 && writeCount + operationGroup.writeCount > ADMIN_WRITES_PER_BATCH) {
      await batch.commit();
      batch = writeBatch(firestore);
      writeCount = 0;
    }
    operationGroup.apply(batch);
    writeCount += operationGroup.writeCount;
  }
  if (writeCount > 0) {
    await batch.commit();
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

function deviceRef(firestore: Firestore, datasetId: string, deviceId: string) {
  return doc(datasetRef(firestore, datasetId), DEVICES, deviceId);
}

function credentialRef(firestore: Firestore, datasetId: string, credentialId: string) {
  return doc(datasetRef(firestore, datasetId), CREDENTIALS, credentialId);
}

function cleanupAuthorityClaimRef(firestore: Firestore, datasetId: string, deviceId: string) {
  return doc(datasetRef(firestore, datasetId), CLEANUP_AUTHORITY_CLAIMS, deviceId);
}

function publicCleanupDeviceRef(firestore: Firestore, datasetId: string, deviceId: string) {
  return doc(datasetRef(firestore, datasetId), PUBLIC_CLEANUP_DEVICES, deviceId);
}
