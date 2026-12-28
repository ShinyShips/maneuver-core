import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import {
  createInMemorySyncQueueState,
  createInMemorySyncQueueStore,
  type InMemorySyncQueueState,
} from '@/core/sync/testing/inMemorySyncQueueStore';

const clientStores = new Map<string, Map<string, ScoutingEntryBase<Record<string, unknown>>>>();
let activeClientId = 'default';

const queueStates = new Map<string, InMemorySyncQueueState>();

/** Each client has its own queue, like its own `localStorage`. */
export const syncQueueStore = createInMemorySyncQueueStore(() => {
  const state = queueStates.get(activeClientId) ?? createInMemorySyncQueueState();
  queueStates.set(activeClientId, state);
  return state;
});

function activeStore() {
  let store = clientStores.get(activeClientId);

  if (!store) {
    store = new Map();
    clientStores.set(activeClientId, store);
  }

  return store;
}

export function __useRemoteSyncContractDbClient(clientId: string): void {
  activeClientId = clientId;
  activeStore();
}

export function __resetRemoteSyncContractDb(): void {
  clientStores.clear();
  queueStates.clear();
  activeClientId = 'default';
}

export function __getRemoteSyncContractEntry(
  id: string
): ScoutingEntryBase<Record<string, unknown>> | undefined {
  return activeStore().get(id);
}

export const db = {
  scoutingData: {
    async get(id: string) {
      return activeStore().get(id);
    },
    async put(entry: ScoutingEntryBase<Record<string, unknown>>) {
      activeStore().set(entry.id, entry);
    },
    async bulkPut(entries: ScoutingEntryBase<Record<string, unknown>>[]) {
      entries.forEach(entry => activeStore().set(entry.id, entry));
    },
    async delete(id: string) {
      activeStore().delete(id);
    },
    async toArray() {
      return [...activeStore().values()];
    },
    async count() {
      return activeStore().size;
    },
  },
};

type ScoutingEntryChange =
  | { operation: 'upsert'; entry: ScoutingEntryBase<Record<string, unknown>> }
  | { operation: 'delete'; documentId: string };

async function applyScoutingEntryChanges(
  changes: readonly ScoutingEntryChange[],
  queueRemoteSync: boolean
): Promise<void> {
  const normalized = new Map<string, ScoutingEntryChange>();
  for (const change of changes) {
    const documentId = change.operation === 'upsert' ? change.entry.id : change.documentId;
    normalized.set(documentId, change);
  }

  for (const [documentId, change] of normalized) {
    const existing = activeStore().get(documentId);
    if (change.operation === 'upsert') {
      activeStore().set(documentId, change.entry);
      if (queueRemoteSync) {
        const { enqueueScoutingEntryUpsert } = await import('@/core/sync/canonicalDocumentQueue');
        await enqueueScoutingEntryUpsert(change.entry);
      }
    } else {
      activeStore().delete(documentId);
      if (queueRemoteSync && existing) {
        const { discardQueuedScoutingEntry } = await import('@/core/sync/canonicalDocumentQueue');
        await discardQueuedScoutingEntry(existing.id);
      }
    }
  }
}

export async function commitLocalScoutingEntryChanges(
  changes: readonly ScoutingEntryChange[]
): Promise<void> {
  await applyScoutingEntryChanges(changes, true);
}

export async function applyRemoteScoutingEntryChanges(
  changes: readonly ScoutingEntryChange[]
): Promise<void> {
  await applyScoutingEntryChanges(changes, false);
}

export async function applyRemoteScoutingEntryIfNewer(
  entry: ScoutingEntryBase<Record<string, unknown>>
): Promise<boolean> {
  const { shouldApplyRemoteScoutingEntry } = await import('@/core/sync/scoutingEntryDocuments');
  const store = activeStore();
  if (!shouldApplyRemoteScoutingEntry(store.get(entry.id), entry)) return false;
  store.set(entry.id, entry);
  return true;
}

export async function maintainScoutingEntryReplica(
  changes: readonly ScoutingEntryChange[]
): Promise<void> {
  await applyScoutingEntryChanges(changes, false);
}

export async function archiveScoutingEntryReplica(
  documentIds: readonly string[],
  archive: (entries: ScoutingEntryBase<Record<string, unknown>>[]) => void | Promise<void>
): Promise<void> {
  const store = activeStore();
  const selected = documentIds.flatMap(id => (store.has(id) ? [store.get(id)!] : []));
  await archive(structuredClone(selected));
  documentIds.forEach(id => store.delete(id));
}

export async function saveScoutingEntry<TGameData = Record<string, unknown>>(
  entry: ScoutingEntryBase<TGameData>
): Promise<void> {
  await commitLocalScoutingEntryChanges([
    { operation: 'upsert', entry: entry as ScoutingEntryBase<Record<string, unknown>> },
  ]);
}

export async function saveScoutingEntries<TGameData = Record<string, unknown>>(
  entries: ScoutingEntryBase<TGameData>[]
): Promise<void> {
  await commitLocalScoutingEntryChanges(
    entries.map(entry => ({
      operation: 'upsert',
      entry: entry as ScoutingEntryBase<Record<string, unknown>>,
    }))
  );
}

export async function deleteScoutingEntry(id: string): Promise<void> {
  await commitLocalScoutingEntryChanges([{ operation: 'delete', documentId: id }]);
}

export async function replaceScoutingEntry<TGameData = Record<string, unknown>>(
  previousDocumentId: string,
  entry: ScoutingEntryBase<TGameData>
): Promise<void> {
  const changes: ScoutingEntryChange[] = [];
  if (previousDocumentId !== entry.id) {
    changes.push({ operation: 'delete', documentId: previousDocumentId });
  }
  changes.push({
    operation: 'upsert',
    entry: entry as ScoutingEntryBase<Record<string, unknown>>,
  });
  await commitLocalScoutingEntryChanges(changes);
}

export async function replaceAllScoutingEntries<TGameData = Record<string, unknown>>(
  entries: ScoutingEntryBase<TGameData>[]
): Promise<void> {
  const incomingIds = new Set(entries.map(entry => entry.id));
  await commitLocalScoutingEntryChanges([
    ...[...activeStore().values()]
      .filter(entry => !incomingIds.has(entry.id))
      .map(entry => ({ operation: 'delete', documentId: entry.id }) as const),
    ...entries.map(
      entry =>
        ({
          operation: 'upsert',
          entry: entry as ScoutingEntryBase<Record<string, unknown>>,
        }) as const
    ),
  ]);
}
