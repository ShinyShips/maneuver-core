import Dexie, { type Table } from 'dexie';
import type { CanonicalDocumentQueueItem } from '@/core/sync/canonicalDocumentQueue';
import type { QueueHealth } from '@/core/sync/types';

export interface SyncQueueStateRow {
  id: 'health';
  health: QueueHealth;
}

/** Where the Remote sync queue keeps unsent work. See docs in `canonicalDocumentQueue.ts`. */
export interface SyncQueueStore {
  /**
   * Do everything in `work` in one step: all of it is saved, or none of it. If a match is being
   * saved at the same time, this joins that save.
   */
  run<T>(mode: 'r' | 'rw', work: () => Promise<T>): Promise<T>;
  /** Call from inside `run`. Waits until the work is really saved, and never runs if it isn't. */
  afterSave(callback: () => void): void;
  getAll(): Promise<CanonicalDocumentQueueItem[]>;
  getMany(ids: readonly string[]): Promise<(CanonicalDocumentQueueItem | undefined)[]>;
  count(): Promise<number>;
  put(items: readonly CanonicalDocumentQueueItem[]): Promise<void>;
  remove(ids: readonly string[]): Promise<void>;
  clear(): Promise<void>;
  getHealth(): Promise<QueueHealth | undefined>;
  putHealth(health: QueueHealth): Promise<void>;
}

export interface SyncQueueTables {
  syncQueue: Table<CanonicalDocumentQueueItem, string>;
  syncQueueState: Table<SyncQueueStateRow, string>;
}

export function createSyncQueueStore(db: Dexie & SyncQueueTables): SyncQueueStore {
  return {
    run: (mode, work) => db.transaction(mode, db.syncQueue, db.syncQueueState, work),
    afterSave(callback) {
      let transaction = Dexie.currentTransaction;
      while (transaction.parent) transaction = transaction.parent;
      // Listeners may read the database, which must not happen in a finished transaction.
      transaction.on('complete', () => Dexie.ignoreTransaction(callback));
    },
    getAll: () => db.syncQueue.toArray(),
    getMany: ids => db.syncQueue.bulkGet([...ids]),
    count: () => db.syncQueue.count(),
    async put(items) {
      await db.syncQueue.bulkPut([...items]);
    },
    remove: ids => db.syncQueue.bulkDelete([...ids]),
    async clear() {
      await db.syncQueue.clear();
      await db.syncQueueState.clear();
    },
    getHealth: async () => (await db.syncQueueState.get('health'))?.health,
    async putHealth(health) {
      await db.syncQueueState.put({ id: 'health', health });
    },
  };
}
