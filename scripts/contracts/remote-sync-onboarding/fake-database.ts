import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { createInMemorySyncQueueStore } from '@/core/sync/testing/inMemorySyncQueueStore';

let entries: ScoutingEntryBase<Record<string, unknown>>[] = [];

export function __setRemoteSyncOnboardingEntries(
  nextEntries: ScoutingEntryBase<Record<string, unknown>>[]
): void {
  entries = structuredClone(nextEntries);
}

export function __getRemoteSyncOnboardingEntries(): ScoutingEntryBase<Record<string, unknown>>[] {
  return structuredClone(entries);
}

export const syncQueueStore = createInMemorySyncQueueStore();

export const db = {
  scoutingData: {
    async toArray() {
      return structuredClone(entries);
    },
  },
};

export async function deleteScoutingEntry(
  id: string,
  _options: { queueRemoteSync?: boolean } = {}
): Promise<void> {
  void _options;
  entries = entries.filter(entry => entry.id !== id);
}
