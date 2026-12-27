import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import type { RescoutEvidence } from '@/core/sync/remoteSyncDocumentStatus';

export type ScoutingEntryRecord = ScoutingEntryBase<Record<string, unknown>>;

export type ScoutingEntryChange =
  | { operation: 'upsert'; entry: ScoutingEntryRecord; rescout?: RescoutEvidence }
  | { operation: 'delete'; documentId: string };

export interface ScoutingEntryChangeStore {
  load(documentIds: readonly string[]): Promise<Array<ScoutingEntryRecord | undefined>>;
  commit(changes: readonly ScoutingEntryChange[]): Promise<void>;
  /** Save the matches and their Remote sync work together. If either fails, neither is saved. */
  transactionWithOutbox(work: () => Promise<void>): Promise<void>;
}

export interface ScoutingEntryChangeProjection {
  applyUpserts(
    entries: readonly ScoutingEntryRecord[],
    previousEntries: readonly ScoutingEntryRecord[]
  ): Promise<void>;
  applyDeletes(entries: readonly ScoutingEntryRecord[]): Promise<void>;
}

export interface ScoutingEntryRemoteSyncOutbox {
  enqueueUpsert(entry: ScoutingEntryRecord, rescout?: RescoutEvidence): void | Promise<void>;
  discard(documentId: string): void | Promise<void>;
}

export interface ScoutingEntryChangeIngressOptions {
  store: ScoutingEntryChangeStore;
  projection: ScoutingEntryChangeProjection;
  outbox: ScoutingEntryRemoteSyncOutbox;
}

export interface ScoutingEntryChangeIngress {
  commitLocal(changes: readonly ScoutingEntryChange[]): Promise<void>;
  applyRemote(changes: readonly ScoutingEntryChange[]): Promise<void>;
  maintainReplica(changes: readonly ScoutingEntryChange[]): Promise<void>;
}

/**
 * Owns every accepted match-scouting write. Local changes update the replica,
 * derived projections, and the Remote sync outbox; remote and maintenance
 * writes use explicit entry points that cannot accidentally requeue work.
 */
export function createScoutingEntryChangeIngress(
  options: ScoutingEntryChangeIngressOptions
): ScoutingEntryChangeIngress {
  const apply = async (
    changes: readonly ScoutingEntryChange[],
    queueRemoteSync: boolean
  ): Promise<void> => {
    const normalizedChanges = normalizeChanges(changes);
    if (normalizedChanges.length === 0) return;

    const documentIds = normalizedChanges.map(change =>
      change.operation === 'upsert' ? change.entry.id : change.documentId
    );
    const previousValues = await options.store.load(documentIds);
    const previousByDocumentId = new Map<string, ScoutingEntryRecord>();
    documentIds.forEach((documentId, index) => {
      const previous = previousValues[index];
      if (previous) previousByDocumentId.set(documentId, previous);
    });

    const upserts = normalizedChanges.flatMap(change =>
      change.operation === 'upsert' ? [change.entry] : []
    );
    const previousUpserts = upserts.flatMap(entry => {
      const previous = previousByDocumentId.get(entry.id);
      return previous ? [previous] : [];
    });
    const deletedEntries = normalizedChanges.flatMap(change => {
      if (change.operation !== 'delete') return [];
      const previous = previousByDocumentId.get(change.documentId);
      return previous ? [previous] : [];
    });

    if (queueRemoteSync) {
      await options.store.transactionWithOutbox(async () => {
        await options.store.commit(normalizedChanges);
        for (const entry of deletedEntries) {
          await options.outbox.discard(entry.id);
        }
        for (const change of normalizedChanges) {
          if (change.operation === 'upsert')
            await options.outbox.enqueueUpsert(change.entry, change.rescout);
        }
      });
    } else {
      await options.store.commit(normalizedChanges);
    }

    if (deletedEntries.length > 0) {
      await options.projection.applyDeletes(deletedEntries);
    }
    if (upserts.length > 0) {
      await options.projection.applyUpserts(upserts, previousUpserts);
    }
  };

  return {
    commitLocal: changes => apply(changes, true),
    applyRemote: changes => apply(changes, false),
    maintainReplica: changes => apply(changes, false),
  };
}

function normalizeChanges(changes: readonly ScoutingEntryChange[]): ScoutingEntryChange[] {
  const byDocumentId = new Map<string, ScoutingEntryChange>();
  for (const change of changes) {
    const documentId = change.operation === 'upsert' ? change.entry.id : change.documentId;
    if (!documentId) continue;
    byDocumentId.set(documentId, change);
  }
  return [...byDocumentId.values()];
}
