/**
 * Generic Dexie database layer for maneuver-core
 *
 * This is the year-agnostic database infrastructure.
 * Game-specific data goes in the `gameData` field as JSON.
 *
 * Two separate databases:
 * 1. MatchScoutingDB - Match scouting entries, and the Remote sync queue
 * 2. PitScoutingDB - Pit scouting/robot capabilities
 */

import Dexie, { type Table } from 'dexie';
import { withReportedAuto, type ReportedAuto } from '@/core/field-map/reportedAutos';
import { combineReportedAutos, mergePitReports } from '@/core/lib/pitReportMerge';
import type { PitReportLocalChange, RemovePitReportOptions } from '@/core/sync/pitReportSyncPort';
import type { Rescout, RescoutEvidence } from '@/core/sync/remoteSyncDocumentStatus';
import type {
  ScoutingEntryBase,
  ScoutingDataExport,
  ImportResult,
  DBStats,
  FilterOptions,
  QueryFilters,
  PitScoutingEntryBase,
  PitScoutingStats,
} from '../types';
import type { CanonicalDocumentQueueItem } from '@/core/sync/canonicalDocumentQueue';
import type { StrategySnapshot, StrategySnapshotCacheMetadata } from '../types/strategy-snapshot';
import {
  createScoutingEntryChangeIngress,
  type ScoutingEntryChange,
  type ScoutingEntryRecord,
} from './scoutingEntryChangeIngress';
import { createSyncQueueStore, type SyncQueueStateRow } from './syncQueueStore';

// ============================================================================
// DATABASE CLASSES
// ============================================================================

/**
 * Main scouting database - stores match scouting entries
 */
export class MatchScoutingDB extends Dexie {
  scoutingData!: Table<ScoutingEntryBase, string>;
  strategySnapshots!: Table<StrategySnapshot, string>;
  strategyCacheMetadata!: Table<StrategySnapshotCacheMetadata, string>;
  /** Kept here so that a match and its place in the queue are saved together. */
  syncQueue!: Table<CanonicalDocumentQueueItem, string>;
  syncQueueState!: Table<SyncQueueStateRow, string>;

  constructor() {
    super('MatchScoutingDB');

    this.version(1).stores({
      scoutingData:
        'id, teamNumber, matchNumber, allianceColor, scoutName, eventKey, matchKey, timestamp, isCorrected, [teamNumber+eventKey], [scoutName+eventKey+matchNumber]',
    });

    this.version(3).stores({
      scoutingData:
        'id, teamNumber, matchNumber, allianceColor, scoutName, eventKey, matchKey, timestamp, isCorrected, [teamNumber+eventKey], [scoutName+eventKey+matchNumber]',
      strategySnapshots: 'id, teamNumber, eventKey, updatedAt, cacheVersion, [teamNumber+eventKey]',
      strategyCacheMetadata: 'id, version, updatedAt',
    });

    this.version(4).stores({ syncQueue: 'id', syncQueueState: 'id' });
  }
}

/**
 * Pit scouting database - stores robot capabilities and measurements
 */
export class PitScoutingDB extends Dexie {
  pitScoutingData!: Table<PitScoutingEntryBase, string>;
  /** Photos kept while their reports wait for review after a device rejoins. */
  heldPhotos!: Table<{ documentId: string; timestamp: number; robotPhoto: string }, string>;

  constructor() {
    super('PitScoutingDB');

    this.version(1).stores({
      pitScoutingData: 'id, teamNumber, eventKey, scoutName, timestamp, [teamNumber+eventKey]',
    });
    this.version(2).stores({ heldPhotos: 'documentId' });
  }
}

// ============================================================================
// DATABASE INSTANCES
// ============================================================================

export const db = new MatchScoutingDB();
export const pitDB = new PitScoutingDB();
export const syncQueueStore = createSyncQueueStore(db);

db.on('blocked', () => {
  console.warn(
    'MatchScoutingDB upgrade blocked. Close other tabs or older app instances, then reload.'
  );
});

db.on('versionchange', () => {
  console.warn(
    'MatchScoutingDB version change detected. Closing current connection so the upgrade can proceed.'
  );
  db.close();
});

// Open databases and log any errors
db.open().catch(error => {
  console.error('Failed to open MatchScoutingDB:', error);
});

pitDB.open().catch(error => {
  console.error('Failed to open PitScoutingDB:', error);
});

// The queue module imports this file, so it can't be imported at the top. Load it before opening a
// transaction, because waiting for it would close the transaction.
let syncQueueModule: typeof import('@/core/sync/canonicalDocumentQueue') | undefined;

const scoutingEntryChangeIngress = createScoutingEntryChangeIngress({
  store: {
    async load(documentIds) {
      return (await db.scoutingData.bulkGet([...documentIds])) as Array<
        ScoutingEntryRecord | undefined
      >;
    },
    async commit(changes) {
      const documentIdsToDelete = changes.flatMap(change =>
        change.operation === 'delete' ? [change.documentId] : []
      );
      const entriesToUpsert = changes.flatMap(change =>
        change.operation === 'upsert' ? [change.entry] : []
      );
      await db.transaction('rw', db.scoutingData, async () => {
        if (documentIdsToDelete.length > 0) {
          await db.scoutingData.bulkDelete(documentIdsToDelete);
        }
        if (entriesToUpsert.length > 0) {
          await db.scoutingData.bulkPut(entriesToUpsert);
        }
      });
    },
    async transactionWithOutbox(work) {
      syncQueueModule ??= await import('@/core/sync/canonicalDocumentQueue');
      await db.transaction('rw', db.scoutingData, db.syncQueue, db.syncQueueState, work);
    },
  },
  projection: {
    async applyUpserts(entries, previousEntries) {
      const { applyScoutingEntriesUpsertToStrategySnapshots } =
        await import('@/core/lib/strategySnapshotCache');
      await applyScoutingEntriesUpsertToStrategySnapshots([...entries], [...previousEntries]);
    },
    async applyDeletes(entries) {
      const { applyScoutingEntriesUpsertToStrategySnapshots } =
        await import('@/core/lib/strategySnapshotCache');
      await applyScoutingEntriesUpsertToStrategySnapshots([], [...entries]);
    },
  },
  outbox: {
    enqueueUpsert: (entry, rescout) => syncQueueModule!.enqueueScoutingEntryUpsert(entry, rescout),
    discard: documentId => syncQueueModule!.discardQueuedScoutingEntry(documentId),
  },
});

// Keep the replica write, outbox notification and projection in order. Recovery must
// not remove an entry while its earlier local write is still waiting to enqueue.
let scoutingEntryChanges = Promise.resolve();
function serializeScoutingEntryChange<TResult>(work: () => Promise<TResult>): Promise<TResult> {
  const operation = scoutingEntryChanges.then(work);
  scoutingEntryChanges = operation.then(() => undefined, () => undefined);
  return operation;
}

export const commitLocalScoutingEntryChanges = async (
  changes: readonly ScoutingEntryChange[]
): Promise<void> => serializeScoutingEntryChange(() => scoutingEntryChangeIngress.commitLocal(changes));

export const applyRemoteScoutingEntryChanges = async (
  changes: readonly ScoutingEntryChange[]
): Promise<void> => serializeScoutingEntryChange(() => scoutingEntryChangeIngress.applyRemote(changes));

export const maintainScoutingEntryReplica = async (
  changes: readonly ScoutingEntryChange[]
): Promise<void> => serializeScoutingEntryChange(() => scoutingEntryChangeIngress.maintainReplica(changes));

/** Apply a team record unless the local one is newer. Compares and saves in one transaction. */
export const applyRemoteScoutingEntryIfNewer = (
  entry: ScoutingEntryRecord
): Promise<boolean> => serializeScoutingEntryChange(async () => {
  const { shouldApplyRemoteScoutingEntry } = await import('@/core/sync/scoutingEntryDocuments');
  const { applyScoutingEntriesUpsertToStrategySnapshots } =
    await import('@/core/lib/strategySnapshotCache');
  const result = await db.transaction('rw', db.scoutingData, async () => {
    const previous = await db.scoutingData.get(entry.id) as ScoutingEntryRecord | undefined;
    if (!shouldApplyRemoteScoutingEntry(previous, entry)) return { applied: false };
    await db.scoutingData.put(entry);
    return { applied: true, previous };
  });
  if (result.applied) {
    await applyScoutingEntriesUpsertToStrategySnapshots([entry], result.previous ? [result.previous] : []);
  }
  return result.applied;
});

/**
 * Remove records after `archive` has saved them. If it throws, nothing is removed. It may also
 * change the Remote sync queue, but must not wait for anything outside this database.
 */
export const archiveScoutingEntryReplica = (
  documentIds: readonly string[],
  archive: (entries: readonly ScoutingEntryRecord[]) => void | Promise<void>
): Promise<void> => serializeScoutingEntryChange(async () => {
  const { applyScoutingEntriesUpsertToStrategySnapshots } =
    await import('@/core/lib/strategySnapshotCache');
  const tables = [db.scoutingData, db.syncQueue, db.syncQueueState];
  const removed = await db.transaction('rw', tables, async () => {
    const entries = (await db.scoutingData.bulkGet([...documentIds]))
      .filter((entry): entry is ScoutingEntryRecord => entry !== undefined);
    await archive(entries);
    await db.scoutingData.bulkDelete([...documentIds]);
    return entries;
  });
  await applyScoutingEntriesUpsertToStrategySnapshots([], removed);
});

// ============================================================================
// SCOUTING DATA CRUD OPERATIONS
// ============================================================================

/**
 * Save a single scouting entry
 */
export const saveScoutingEntry = async <TGameData = Record<string, unknown>>(
  entry: ScoutingEntryBase<TGameData>,
  rescout?: Rescout
): Promise<void> => {
  await commitLocalScoutingEntryChanges([
    { operation: 'upsert', entry: entry as ScoutingEntryRecord, rescout },
  ]);
};

/**
 * Save multiple scouting entries (bulk operation)
 */
export const saveScoutingEntries = async <TGameData = Record<string, unknown>>(
  entries: ScoutingEntryBase<TGameData>[]
): Promise<void> => {
  await commitLocalScoutingEntryChanges(
    entries.map(entry => ({ operation: 'upsert', entry: entry as ScoutingEntryRecord }))
  );
};

export const replaceScoutingEntry = async <TGameData = Record<string, unknown>>(
  previousDocumentId: string,
  entry: ScoutingEntryBase<TGameData>,
  rescout?: RescoutEvidence
): Promise<void> => {
  const changes: ScoutingEntryChange[] = [];
  if (previousDocumentId !== entry.id) {
    changes.push({ operation: 'delete', documentId: previousDocumentId });
  }
  changes.push({ operation: 'upsert', entry: entry as ScoutingEntryRecord, rescout });
  await commitLocalScoutingEntryChanges(changes);
};

export const replaceAllScoutingEntries = async <TGameData = Record<string, unknown>>(
  entries: ScoutingEntryBase<TGameData>[]
): Promise<void> => {
  const existingEntries = await db.scoutingData.toArray();
  const incomingDocumentIds = new Set(entries.map(entry => entry.id));
  await commitLocalScoutingEntryChanges([
    ...existingEntries
      .filter(entry => !incomingDocumentIds.has(entry.id))
      .map(entry => ({ operation: 'delete', documentId: entry.id }) as const),
    ...entries.map(
      entry => ({ operation: 'upsert', entry: entry as ScoutingEntryRecord }) as const
    ),
  ]);
};

/**
 * Load all scouting entries
 */
export const loadAllScoutingEntries = async <TGameData = Record<string, unknown>>(): Promise<
  ScoutingEntryBase<TGameData>[]
> => {
  return (await db.scoutingData.toArray()) as ScoutingEntryBase<TGameData>[];
};

/**
 * Load scouting entries for a specific team
 */
export const loadScoutingEntriesByTeam = async <TGameData = Record<string, unknown>>(
  teamNumber: number
): Promise<ScoutingEntryBase<TGameData>[]> => {
  return (await db.scoutingData
    .where('teamNumber')
    .equals(teamNumber)
    .toArray()) as ScoutingEntryBase<TGameData>[];
};

/**
 * Load scouting entries for a specific match
 */
export const loadScoutingEntriesByMatch = async <TGameData = Record<string, unknown>>(
  matchNumber: number
): Promise<ScoutingEntryBase<TGameData>[]> => {
  return (await db.scoutingData
    .where('matchNumber')
    .equals(matchNumber)
    .toArray()) as ScoutingEntryBase<TGameData>[];
};

/**
 * Load scouting entries for a specific event
 */
export const loadScoutingEntriesByEvent = async <TGameData = Record<string, unknown>>(
  eventKey: string
): Promise<ScoutingEntryBase<TGameData>[]> => {
  return (await db.scoutingData
    .where('eventKey')
    .equals(eventKey.toLowerCase())
    .toArray()) as ScoutingEntryBase<TGameData>[];
};

/**
 * Load scouting entries for a team at a specific event
 */
export const loadScoutingEntriesByTeamAndEvent = async <TGameData = Record<string, unknown>>(
  teamNumber: number,
  eventKey: string
): Promise<ScoutingEntryBase<TGameData>[]> => {
  return (await db.scoutingData
    .where('[teamNumber+eventKey]')
    .equals([teamNumber, eventKey.toLowerCase()])
    .toArray()) as ScoutingEntryBase<TGameData>[];
};

/**
 * Find existing entry by match/team/alliance/event
 */
export const findExistingScoutingEntry = async <TGameData = Record<string, unknown>>(
  matchNumber: number,
  teamNumber: number,
  allianceColor: 'red' | 'blue',
  eventKey: string
): Promise<ScoutingEntryBase<TGameData> | undefined> => {
  const entries = (await db.scoutingData
    .where({ matchNumber, teamNumber, allianceColor, eventKey: eventKey.toLowerCase() })
    .toArray()) as ScoutingEntryBase<TGameData>[];

  return entries[0];
};

/**
 * Update entry with correction metadata
 */
export const updateScoutingEntryWithCorrection = async <TGameData = Record<string, unknown>>(
  id: string,
  newData: ScoutingEntryBase<TGameData>,
  correctionNotes: string,
  correctedBy: string
): Promise<void> => {
  const existing = await db.scoutingData.get(id);
  if (!existing) {
    throw new Error('Entry not found');
  }

  const updatedEntry: Partial<ScoutingEntryBase<Record<string, unknown>>> = {
    ...(newData as ScoutingEntryBase<Record<string, unknown>>),
    timestamp: Date.now(),
    isCorrected: true,
    correctionCount: (existing.correctionCount || 0) + 1,
    lastCorrectedAt: Date.now(),
    lastCorrectedBy: correctedBy,
    correctionNotes: correctionNotes,
  };

  // Moving the correction to another match is a different report, not an edit of this one.
  await replaceScoutingEntry(
    id,
    updatedEntry as ScoutingEntryRecord,
    updatedEntry.id === id ? 'keep-pending' : undefined
  );
};

/**
 * Delete a single scouting entry
 */
export const deleteScoutingEntry = async (id: string): Promise<void> =>
  commitLocalScoutingEntryChanges([{ operation: 'delete', documentId: id }]);

/**
 * Toggle whether a scouting entry should be excluded from aggregate stats.
 */
export const updateScoutingEntryIgnoreForStats = async (
  id: string,
  ignoreForStats: boolean
): Promise<void> => {
  const existing = await db.scoutingData.get(id);
  if (!existing) {
    throw new Error(`Scouting entry not found: ${id}`);
  }

  await commitLocalScoutingEntryChanges([
    {
      operation: 'upsert',
      entry: { ...existing, ignoreForStats },
      rescout: 'keep-pending',
    },
  ]);
};

/**
 * Clear all scouting data
 */
export const clearAllScoutingData = async (): Promise<void> => {
  await db.scoutingData.clear();
  await db.strategySnapshots.clear();
  await db.strategyCacheMetadata.clear();
};

// ============================================================================
// STATISTICS AND UTILITIES
// ============================================================================

/**
 * Get database statistics
 */
export const getDBStats = async (): Promise<DBStats> => {
  const entries = await db.scoutingData.toArray();

  const teams = new Set<string>();
  const matches = new Set<string>();
  const scouts = new Set<string>();
  const events = new Set<string>();
  let oldestEntry: number | undefined;
  let newestEntry: number | undefined;

  entries.forEach(entry => {
    if (entry.teamNumber) teams.add(String(entry.teamNumber));
    if (entry.matchNumber) matches.add(String(entry.matchNumber));
    if (entry.scoutName) scouts.add(entry.scoutName);
    if (entry.eventKey) events.add(entry.eventKey);

    if (!oldestEntry || entry.timestamp < oldestEntry) oldestEntry = entry.timestamp;
    if (!newestEntry || entry.timestamp > newestEntry) newestEntry = entry.timestamp;
  });

  return {
    totalEntries: entries.length,
    teams: Array.from(teams).sort((a, b) => Number(a) - Number(b)),
    matches: Array.from(matches).sort((a, b) => Number(a) - Number(b)),
    scouts: Array.from(scouts).sort(),
    events: Array.from(events).sort(),
    oldestEntry,
    newestEntry,
  };
};

/**
 * Get filter options for UI dropdowns
 */
export const getFilterOptions = async (): Promise<FilterOptions> => {
  const stats = await getDBStats();
  const entries = await db.scoutingData.toArray();

  const alliances = [
    ...new Set(entries.map(e => e.allianceColor).filter(Boolean)),
  ].sort() as string[];

  return {
    teams: stats.teams,
    matches: stats.matches,
    events: stats.events,
    alliances,
    scouts: stats.scouts,
  };
};

/**
 * Advanced query with multiple filters
 */
export const queryScoutingEntries = async <TGameData = Record<string, unknown>>(
  filters: QueryFilters
): Promise<ScoutingEntryBase<TGameData>[]> => {
  let collection = db.scoutingData.toCollection();

  if (filters.dateRange) {
    collection = collection.filter(
      entry =>
        entry.timestamp >= filters.dateRange!.start && entry.timestamp <= filters.dateRange!.end
    );
  }

  const results = await collection.toArray();

  return results.filter(entry => {
    if (filters.teamNumbers && entry.teamNumber && !filters.teamNumbers.includes(entry.teamNumber))
      return false;
    if (
      filters.matchNumbers &&
      entry.matchNumber &&
      !filters.matchNumbers.includes(entry.matchNumber)
    )
      return false;
    if (filters.eventKeys && entry.eventKey && !filters.eventKeys.includes(entry.eventKey))
      return false;
    if (
      filters.alliances &&
      entry.allianceColor &&
      !filters.alliances.includes(entry.allianceColor)
    )
      return false;
    if (filters.scoutNames && entry.scoutName && !filters.scoutNames.includes(entry.scoutName))
      return false;
    return true;
  }) as ScoutingEntryBase<TGameData>[];
};

// ============================================================================
// IMPORT/EXPORT
// ============================================================================

export const exportScoutingData = async <TGameData = Record<string, unknown>>(): Promise<
  ScoutingDataExport<TGameData>
> => {
  const entries = (await loadAllScoutingEntries()) as ScoutingEntryBase<TGameData>[];
  return {
    entries,
    exportedAt: Date.now(),
    version: '3.0-maneuver-core',
  };
};

export const importScoutingData = async <TGameData = Record<string, unknown>>(
  importData: { entries: ScoutingEntryBase<TGameData>[] },
  mode: 'append' | 'overwrite' = 'append'
): Promise<ImportResult> => {
  try {
    if (mode === 'overwrite') {
      await replaceAllScoutingEntries(importData.entries);
      return { success: true, importedCount: importData.entries.length };
    } else {
      const existingIds = await db.scoutingData.orderBy('id').keys();
      const existingIdSet = new Set(existingIds);
      const newEntries = importData.entries.filter(entry => !existingIdSet.has(entry.id));
      await saveScoutingEntries(newEntries);
      return {
        success: true,
        importedCount: newEntries.length,
        duplicatesSkipped: importData.entries.length - newEntries.length,
      };
    }
  } catch (error) {
    console.error('Import failed:', error);
    return {
      success: false,
      importedCount: 0,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
};

// ============================================================================
// PIT SCOUTING OPERATIONS
// ============================================================================

const pitReportListeners = new Set<(change: PitReportLocalChange) => void | Promise<void>>();

// The queue is in the other database, so saving a report and queueing it are two steps. Nothing
// else may add or remove a report in between.
let pitReportChanges = Promise.resolve();
function serializePitReportChange<TResult>(work: () => Promise<TResult>): Promise<TResult> {
  const operation = pitReportChanges.then(work);
  pitReportChanges = operation.then(() => undefined, () => undefined);
  return operation;
}

const notifyPitReportListeners = async (change: PitReportLocalChange): Promise<void> => {
  await Promise.all([...pitReportListeners].map(listener => listener(change)));
};

/** Called after a pit report is saved or deleted on this device, but not for synced changes. */
export const subscribePitReportChanges = (
  listener: (change: PitReportLocalChange) => void | Promise<void>
): (() => void) => {
  pitReportListeners.add(listener);
  return () => pitReportListeners.delete(listener);
};

const normalizeEventKey = (eventKey: string): string => eventKey.trim().toLowerCase();

/** Every saved report for this team and event, newest first. There should only be one. */
const findPitReports = async (
  teamNumber: number,
  eventKey: string
): Promise<PitScoutingEntryBase[]> => {
  const reports = await pitDB.pitScoutingData.where('teamNumber').equals(teamNumber).toArray();
  return reports
    .filter(report => normalizeEventKey(report.eventKey) === normalizeEventKey(eventKey))
    .sort((a, b) => b.timestamp - a.timestamp);
};

const toPitReportId = (report: Pick<PitScoutingEntryBase, 'teamNumber' | 'eventKey'>): string =>
  `${normalizeEventKey(report.eventKey)}:${report.teamNumber}`;

const findPitReportsById = (documentId: string): Promise<PitScoutingEntryBase[]> => {
  const separator = documentId.lastIndexOf(':');
  return findPitReports(
    Number(documentId.slice(separator + 1)),
    documentId.slice(0, separator)
  );
};

export interface SavePitReportOptions {
  /** The timestamp of the saved report the scout opened and changed. */
  editedFrom?: number;
  rescout?: Rescout;
}

/**
 * Saves a pit report. There is one report per team and event, so a second one is combined with the
 * first instead of being added next to it. An edit of the saved report replaces it.
 */
export const savePitScoutingEntry = (
  entry: PitScoutingEntryBase,
  { editedFrom, rescout }: SavePitReportOptions = {}
): Promise<void> => serializePitReportChange(async () => {
  const change = await pitDB.transaction('rw', pitDB.pitScoutingData, async () => {
    const [current, ...duplicates] = await findPitReports(entry.teamNumber, entry.eventKey);
    const isEdit = current !== undefined && editedFrom === current.timestamp;
    // Earlier versions could save two reports for one team.
    const existing = duplicates.reduce<PitScoutingEntryBase | undefined>(
      (combined, report) => combined && mergePitReports(combined, report),
      current
    );
    const report =
      existing && !isEdit
        ? mergePitReports(existing, entry)
        : {
            ...entry,
            id: existing?.id ?? entry.id,
            eventKey: existing?.eventKey ?? entry.eventKey,
            // Match Strategy may have changed an auto while the form was open.
            gameData: {
              ...entry.gameData,
              ...combineReportedAutos(existing?.gameData, entry.gameData),
            },
          };

    // The ids say which shared photo this is, so they only stay with the same photo.
    delete report.robotPhotoId;
    delete report.pendingPhotoId;
    if (existing && report.robotPhoto === existing.robotPhoto) {
      if (existing.robotPhotoId) report.robotPhotoId = existing.robotPhotoId;
      if (existing.pendingPhotoId) report.pendingPhotoId = existing.pendingPhotoId;
    }

    await pitDB.pitScoutingData.bulkDelete(duplicates.map(duplicate => duplicate.id));
    await pitDB.pitScoutingData.put(report);
    return { operation: 'upsert', report, isEdit, rescout } as const;
  });
  await notifyPitReportListeners(change);
});

/**
 * Adds, changes or deletes one reported auto, in the team's pit report for this event. The report
 * keeps its date, because nobody looked at its other answers again.
 */
export const saveReportedAuto = (
  { teamNumber, eventKey, scoutName }: Pick<PitScoutingEntryBase, 'teamNumber' | 'eventKey' | 'scoutName'>,
  auto: ReportedAuto
): Promise<void> => serializePitReportChange(async () => {
  const change = await pitDB.transaction('rw', pitDB.pitScoutingData, async () => {
    const [current, ...duplicates] = await findPitReports(teamNumber, eventKey);
    const existing = duplicates.reduce<PitScoutingEntryBase | undefined>(
      (combined, report) => combined && mergePitReports(combined, report),
      current
    );
    const report: PitScoutingEntryBase = {
      ...(existing ?? {
        id: `pit-${teamNumber}-${eventKey}-${crypto.randomUUID()}`,
        teamNumber,
        eventKey,
        scoutName,
        timestamp: Date.now(),
      }),
      gameData: withReportedAuto(existing?.gameData ?? {}, auto),
    };
    await pitDB.pitScoutingData.bulkDelete(duplicates.map(duplicate => duplicate.id));
    await pitDB.pitScoutingData.put(report);
    return { operation: 'upsert', report, isEdit: existing !== undefined } as const;
  });
  await notifyPitReportListeners(change);
});

export const loadPitReport = async (
  documentId: string
): Promise<PitScoutingEntryBase | undefined> => (await findPitReportsById(documentId))[0];

/** Used by Remote sync. See `PitReportSyncPort`. */
export const updatePitReport = (
  documentId: string,
  change: (current: PitScoutingEntryBase | undefined) => PitScoutingEntryBase | null | undefined
): Promise<PitScoutingEntryBase | undefined> =>
  pitDB.transaction('rw', pitDB.pitScoutingData, async () => {
    const reports = await findPitReportsById(documentId);
    const next = change(reports[0]);
    if (next === undefined) return reports[0];
    await pitDB.pitScoutingData.bulkDelete(
      reports.map(report => report.id).filter(id => id !== next?.id)
    );
    if (next) await pitDB.pitScoutingData.put(next);
    return next ?? undefined;
  });

/** Used by Remote sync. See `PitReportSyncPort`. */
export const removePitReports = (
  documentIds: readonly string[],
  save: (reports: PitScoutingEntryBase[]) => void,
  { holdPhotos = false, afterRemove }: RemovePitReportOptions = {}
): Promise<void> => serializePitReportChange(async () => {
  await pitDB.transaction('rw', pitDB.pitScoutingData, pitDB.heldPhotos, async () => {
    const wanted = new Set(documentIds);
    const reports = (await pitDB.pitScoutingData.toArray()).filter(report =>
      wanted.has(toPitReportId(report))
    );
    save(reports);
    if (holdPhotos) {
      await pitDB.heldPhotos.bulkPut(
        reports.flatMap(({ robotPhoto, timestamp, ...report }) =>
          robotPhoto
            ? [{ documentId: toPitReportId(report), timestamp, robotPhoto }]
            : []
        )
      );
    }
    await pitDB.pitScoutingData.bulkDelete(reports.map(report => report.id));
  });
  await afterRemove?.();
});

/** Used by Remote sync. See `PitReportSyncPort`. */
export const takeHeldPitPhoto = (
  documentId: string,
  timestamp: number
): Promise<string | undefined> =>
  pitDB.transaction('rw', pitDB.heldPhotos, async () => {
    const held = await pitDB.heldPhotos.get(documentId);
    if (held?.timestamp !== timestamp) return undefined;
    await pitDB.heldPhotos.delete(documentId);
    return held.robotPhoto;
  });

export const loadAllPitScoutingEntries = async (): Promise<PitScoutingEntryBase[]> => {
  return await pitDB.pitScoutingData.toArray();
};

export const loadPitScoutingByTeam = async (
  teamNumber: number
): Promise<PitScoutingEntryBase[]> => {
  return await pitDB.pitScoutingData.where('teamNumber').equals(teamNumber).toArray();
};

export const loadPitScoutingByTeamAndEvent = async (
  teamNumber: number,
  eventKey: string
): Promise<PitScoutingEntryBase | undefined> => {
  return (await findPitReports(teamNumber, eventKey))[0];
};

export const loadPitScoutingByEvent = async (eventKey: string): Promise<PitScoutingEntryBase[]> => {
  return await pitDB.pitScoutingData.where('eventKey').equals(eventKey).toArray();
};

export const deletePitScoutingEntry = (
  id: string
): Promise<void> => serializePitReportChange(async () => {
  const report = await pitDB.pitScoutingData.get(id);
  if (!report) return;
  await pitDB.pitScoutingData.delete(id);
  const documentId = toPitReportId(report);
  await notifyPitReportListeners({ operation: 'delete', documentId });
});

export const clearAllPitScoutingData = async (): Promise<void> => {
  await pitDB.pitScoutingData.clear();
};

export const getPitScoutingStats = async (): Promise<PitScoutingStats> => {
  const entries = await pitDB.pitScoutingData.toArray();
  const teams = [...new Set(entries.map(e => e.teamNumber))].sort((a, b) => a - b);
  const events = [...new Set(entries.map(e => e.eventKey))].sort();
  const scouts = [...new Set(entries.map(e => e.scoutName))].sort();

  return {
    totalEntries: entries.length,
    teams,
    events,
    scouts,
  };
};
