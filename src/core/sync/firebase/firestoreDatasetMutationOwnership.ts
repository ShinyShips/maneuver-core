import { runTransaction, type Firestore, type Transaction } from 'firebase/firestore';
import {
  datasetRef,
  operationLockRef,
  type FirestoreDatasetMutationLockRecord,
} from './firestoreDatasetContext';

const MUTATION_LEASE_MS = 120_000;
const MUTATION_HEARTBEAT_MS = 20_000;

type MutationIntent = 'snapshot' | 'restore' | 'membership-reset';

/** Owns one long-running mutation. Every publication reads its ownership in the
 * same transaction as its writes, so lease takeover also fences paused writers.
 * Expiry never unlocks ordinary clients: only a matching recovery can take over.
 */
export class FirestoreDatasetMutationOwnership {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private lost = false;

  private constructor(
    private readonly firestore: Firestore,
    private readonly datasetId: string,
    private readonly operationId: string,
    readonly recoveringInterruptedMutation: boolean
  ) {
    this.scheduleHeartbeat();
  }

  static async acquire(
    firestore: Firestore,
    datasetId: string,
    intent: MutationIntent
  ): Promise<FirestoreDatasetMutationOwnership> {
    const operationId = crypto.randomUUID();
    const recoveringInterruptedMutation = await runTransaction(firestore, async transaction => {
      const dataset = await transaction.get(datasetRef(firestore, datasetId));
      const reference = operationLockRef(firestore, datasetId);
      const snapshot = await transaction.get(reference);
      const lock = snapshot.data() as FirestoreDatasetMutationLockRecord | undefined;
      const now = Date.now();
      const kind = intent === 'membership-reset' ? intent : 'restore';
      if (lock) {
        const expired = leaseExpiresAt(lock) <= now;
        const recoverable = lock.status === 'failed' || (lock.status === 'active' && expired);
        if (lock.kind !== kind || intent === 'snapshot' || !recoverable) {
          throw new Error(
            lock.kind === 'membership-reset'
              ? `Remote sync dataset ${datasetId} already has a membership reset running.`
              : lock.status === 'failed'
                ? `Remote sync dataset ${datasetId} has a failed recovery action requiring restore.`
                : `Remote sync dataset ${datasetId} already has a recovery action running; interrupted recovery requires restore.`
          );
        }
      }
      if (intent === 'membership-reset' && !dataset.exists()) {
        throw new Error(`Remote sync dataset not found: ${datasetId}`);
      }
      transaction.set(reference, {
        kind,
        operationId,
        acquiredAt: now,
        leaseExpiresAt: now + MUTATION_LEASE_MS,
        status: 'active',
      } satisfies FirestoreDatasetMutationLockRecord);
      return lock !== undefined;
    });
    return new FirestoreDatasetMutationOwnership(
      firestore,
      datasetId,
      operationId,
      recoveringInterruptedMutation
    );
  }

  async commit<TResult>(
    apply: (transaction: Transaction) => TResult | Promise<TResult>,
    release = false
  ): Promise<TResult> {
    if (this.stopped || this.lost) throw this.ownershipLost();
    const result = await runTransaction(this.firestore, async transaction => {
      const reference = operationLockRef(this.firestore, this.datasetId);
      const snapshot = await transaction.get(reference);
      const lock = snapshot.data() as FirestoreDatasetMutationLockRecord | undefined;
      if (
        !lock ||
        lock.operationId !== this.operationId ||
        lock.status !== 'active' ||
        leaseExpiresAt(lock) <= Date.now()
      ) {
        this.lost = true;
        throw this.ownershipLost();
      }
      const value = await apply(transaction);
      if (release) transaction.delete(reference);
      else transaction.set(reference, { ...lock, leaseExpiresAt: Date.now() + MUTATION_LEASE_MS });
      return value;
    });
    if (release) this.stop();
    return result;
  }

  async finish(failed: boolean): Promise<void> {
    this.stop();
    await runTransaction(this.firestore, async transaction => {
      const reference = operationLockRef(this.firestore, this.datasetId);
      const snapshot = await transaction.get(reference);
      if (snapshot.data()?.operationId !== this.operationId) return;
      if (failed) {
        transaction.set(reference, { ...snapshot.data(), status: 'failed', failedAt: Date.now() });
      } else transaction.delete(reference);
    });
  }

  private stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private scheduleHeartbeat(): void {
    this.timer = setTimeout(() => {
      void this.commit(() => undefined)
        .catch(() => {
          // A failed renewal makes this owner fail closed. Its last durable lease
          // still controls when another recovery may take over.
          this.lost = true;
        })
        .finally(() => {
          if (!this.stopped && !this.lost) this.scheduleHeartbeat();
        });
    }, MUTATION_HEARTBEAT_MS);
  }

  private ownershipLost(): Error {
    return new Error(
      `Remote sync dataset ${this.datasetId} mutation ownership was lost; retry recovery.`
    );
  }
}

function leaseExpiresAt(lock: FirestoreDatasetMutationLockRecord): number {
  // Old records predate leases. A bounded grace from acquisition lets an
  // upgraded Recovery agent recover them without opening ordinary sync access.
  return lock.leaseExpiresAt ?? lock.acquiredAt + MUTATION_LEASE_MS;
}
