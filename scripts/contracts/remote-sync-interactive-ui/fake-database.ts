import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { createInMemorySyncQueueStore } from '@/core/sync/testing/inMemorySyncQueueStore';

type Entry = ScoutingEntryBase<Record<string, unknown>>;
let entries: Entry[] = [];
let pitEntries: unknown[] = [];

export function __setInteractiveScoutingEntries(nextEntries: Entry[]): void {
  entries = structuredClone(nextEntries);
}

export function __getInteractiveScoutingEntries(): Entry[] {
  return structuredClone(entries);
}

const scoutingDataTable = {
  async toArray() {
    return structuredClone(entries);
  },
  async bulkPut(nextEntries: Entry[]) {
    for (const entry of nextEntries) {
      entries = entries.filter(existing => existing.id !== entry.id);
      entries.push(structuredClone(entry));
    }
  },
  async put(entry: Entry) {
    entries = entries.filter(existing => existing.id !== entry.id);
    entries.push(structuredClone(entry));
    return entry.id;
  },
  async delete(id: string) {
    entries = entries.filter(entry => entry.id !== id);
  },
  async clear() {
    entries = [];
  },
};

export const syncQueueStore = createInMemorySyncQueueStore();
export const db = { scoutingData: scoutingDataTable };
export const pitDB = {
  pitScoutingData: {
    async toArray() {
      return structuredClone(pitEntries);
    },
    async clear() {
      pitEntries = [];
    },
  },
};

export async function maintainScoutingEntryReplica(
  changes: Array<
    { operation: 'upsert'; entry: Entry } | { operation: 'delete'; documentId: string }
  >
): Promise<void> {
  for (const change of changes) {
    if (change.operation === 'delete') {
      entries = entries.filter(entry => entry.id !== change.documentId);
    } else {
      await scoutingDataTable.put(change.entry);
    }
  }
}

export async function applyRemoteScoutingEntryChanges(): Promise<void> {}

export async function applyRemoteScoutingEntryIfNewer(entry: Entry): Promise<boolean> {
  const { shouldApplyRemoteScoutingEntry } = await import('@/core/sync/scoutingEntryDocuments');
  if (
    !shouldApplyRemoteScoutingEntry(
      entries.find(existing => existing.id === entry.id),
      entry
    )
  ) {
    return false;
  }
  entries = entries.filter(existing => existing.id !== entry.id);
  entries.push(structuredClone(entry));
  return true;
}

export async function archiveScoutingEntryReplica(
  documentIds: readonly string[],
  archive: (selected: Entry[]) => void | Promise<void>
): Promise<void> {
  const ids = new Set(documentIds);
  await archive(structuredClone(entries.filter(entry => ids.has(entry.id))));
  entries = entries.filter(entry => !ids.has(entry.id));
}

export async function saveScoutingEntry(entry: Entry): Promise<string> {
  await scoutingDataTable.put(entry);
  return entry.id;
}

export async function saveScoutingEntries(nextEntries: Entry[]): Promise<void> {
  await scoutingDataTable.bulkPut(nextEntries);
}

export async function replaceAllScoutingEntries(nextEntries: Entry[]): Promise<void> {
  entries = structuredClone(nextEntries);
}

export async function replaceScoutingEntry(entry: Entry): Promise<void> {
  await scoutingDataTable.put(entry);
}

export async function deleteScoutingEntry(id: string): Promise<void> {
  await scoutingDataTable.delete(id);
}

export async function clearAllScoutingData(): Promise<void> {
  entries = [];
}

export async function exportScoutingData() {
  return { entries: structuredClone(entries), version: '1.0', exportedAt: Date.now() };
}

export async function loadScoutingEntriesByMatch(): Promise<Entry[]> {
  return [];
}

export async function loadScoutingEntriesByEvent(): Promise<Entry[]> {
  return [];
}

export async function updateScoutingEntryIgnoreForStats(): Promise<void> {}

export async function savePitScoutingEntry(entry: unknown): Promise<void> {
  pitEntries.push(structuredClone(entry));
}

export async function loadPitScoutingByTeamAndEvent(): Promise<unknown[]> {
  return [];
}

export async function loadAllPitScoutingEntries(): Promise<unknown[]> {
  return structuredClone(pitEntries);
}

export async function loadPitScoutingByTeam(): Promise<unknown[]> {
  return [];
}

export async function loadPitScoutingByEvent(): Promise<unknown[]> {
  return [];
}

export async function deletePitScoutingEntry(): Promise<void> {}

export async function clearAllPitScoutingData(): Promise<void> {
  pitEntries = [];
}

export async function getPitScoutingStats() {
  return { totalEntries: 0, uniqueTeams: 0, uniqueEvents: 0 };
}
