import { syncQueueStore } from '@/core/db/database';
import { isDemoRecord, isDemoScout } from '../lib/demoEvent';
import type { SyncQueueStore } from '@/core/db/syncQueueStore';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import {
  createScoutingEntrySyncDocumentCandidate,
  shouldQueueScoutingEntryForConnection,
  type ScoutingEntrySyncDocument,
} from './scoutingEntryDocuments';
import { createCanonicalDocumentIdentity } from './canonicalDocumentIdentity';
import { assertCanonicalDocumentPayload } from './canonicalDocumentValidation';
import { eventSyncScopeIncludes } from './eventSyncScopeModel';
import {
  createPitReportDocumentCandidate,
  type PitReportDocumentCandidate,
} from './pitReportDocuments';
import type { PitScoutingEntryBase } from '@/core/types/pit-scouting';
import { loadRemoteSyncConnection, type RemoteSyncConnection } from './remoteSyncConnection';
import {
  loadAppliedRevision,
  markRemoteSyncDocumentsSynced,
  markRemoteSyncDocumentUnsynced,
  type RescoutEvidence,
} from './remoteSyncDocumentStatus';
import type { QueueHealth } from './types';

export const CANONICAL_DOCUMENT_QUEUE_CHANGED_EVENT = 'remoteSyncQueueChanged';
export const CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT = 'remoteSyncQueueWorkAvailable';

const OTHER_TABS_SIGNAL_KEY = 'maneuver.remoteSync.queueChanged';

const LEGACY_QUEUE_KEY = 'maneuver.remoteSync.canonicalDocumentQueue';
const LEGACY_SCOUTING_QUEUE_KEY = 'maneuver.remoteSync.scoutingQueue';
const LEGACY_SCOUT_PROFILE_QUEUE_KEY = 'maneuver.remoteSync.scoutProfileQueue';
const LEGACY_QUEUE_HEALTH_KEY = 'maneuver.remoteSync.queueHealth';
const LEGACY_STORAGE_KEYS = [
  LEGACY_QUEUE_KEY,
  LEGACY_SCOUTING_QUEUE_KEY,
  LEGACY_SCOUT_PROFILE_QUEUE_KEY,
  LEGACY_QUEUE_HEALTH_KEY,
];

type ScoutingDocumentCandidate = Omit<
  ScoutingEntrySyncDocument,
  'datasetId' | 'revision' | 'updatedAt' | 'updatedByDeviceId'
>;

interface CanonicalDocumentQueueItemBase {
  id: string;
  /** Absent only on entries persisted before version-aware acknowledgments. */
  writeToken?: string;
  datasetId: string;
  deviceId: string;
  documentId: string;
  queuedAt: number;
  attempts: number;
}

export interface MatchScoutingQueueItem extends CanonicalDocumentQueueItemBase {
  documentType: 'match-scouting-entry';
  operation: 'upsert';
  document: ScoutingDocumentCandidate;
  rescoutAfterRevision?: number;
}

export interface ScoutProfileQueueItem extends CanonicalDocumentQueueItemBase {
  documentType: 'scout-profile';
  operation: 'upsert';
  scoutName: string;
}

export interface PitReportQueueItem extends CanonicalDocumentQueueItemBase {
  documentType: 'pit-scouting-entry';
  operation: 'upsert';
  document: PitReportDocumentCandidate;
  rescoutAfterRevision?: number;
  basedOnRevision?: number;
}

export type CanonicalDocumentQueueItem =
  | MatchScoutingQueueItem
  | PitReportQueueItem
  | ScoutProfileQueueItem;

export function sameQueuedWrite(
  left: CanonicalDocumentQueueItem | undefined,
  right: CanonicalDocumentQueueItem | undefined
): boolean {
  return (
    left === right ||
    (!!left &&
      !!right &&
      left.id === right.id &&
      left.writeToken === right.writeToken &&
      left.queuedAt === right.queuedAt)
  );
}

export type CanonicalDocumentQueueIntent =
  | Omit<MatchScoutingQueueItem, 'id' | 'writeToken' | 'queuedAt' | 'attempts'>
  | Omit<PitReportQueueItem, 'id' | 'writeToken' | 'queuedAt' | 'attempts'>
  | Omit<ScoutProfileQueueItem, 'id' | 'writeToken' | 'queuedAt' | 'attempts'>;

export interface CanonicalDocumentQueueFilter {
  datasetId?: string;
  deviceId?: string;
  documentType?: CanonicalDocumentQueueItem['documentType'];
}

/** Releases before the queue moved to IndexedDB kept it in `localStorage`. */
interface LegacyStorage {
  getItem(key: string): string | null;
  removeItem(key: string): void;
}

export interface CreateCanonicalDocumentQueueOptions {
  store: SyncQueueStore;
  /** Checked before every step, because an old version of the app may be open in another tab. */
  legacyStorage?: () => LegacyStorage | undefined;
  now?: () => number;
  publishChange?: () => void;
  publishWorkAvailable?: () => void;
}

type QueueTarget = Pick<
  CanonicalDocumentQueueItem,
  'datasetId' | 'deviceId' | 'documentType' | 'documentId'
>;

/**
 * Work waiting to be sent to the team. It lives in the same database as match scouting, so a match
 * and its place in the queue are saved together. Each method is one step: it finishes completely
 * or changes nothing. Anything read earlier may be out of date by the next step, so remove items
 * with `acknowledgeUnchanged` unless a newer version should go too.
 */
export interface CanonicalDocumentQueue {
  enqueue(intent: CanonicalDocumentQueueIntent): Promise<CanonicalDocumentQueueItem>;
  /** Save every intent, or none if the browser's storage is full. */
  enqueueAll(
    intents: readonly CanonicalDocumentQueueIntent[],
    /** Pass false if a sync must not start yet. */
    options?: { announce?: boolean }
  ): Promise<CanonicalDocumentQueueItem[]>;
  /** Replace what is waiting for one document, based on what is waiting now. */
  replace(
    target: QueueTarget,
    create: (pending: CanonicalDocumentQueueItem | undefined) => CanonicalDocumentQueueIntent
  ): Promise<CanonicalDocumentQueueItem>;
  list(filter?: CanonicalDocumentQueueFilter): Promise<CanonicalDocumentQueueItem[]>;
  markAttempted(itemIds: readonly string[]): Promise<void>;
  acknowledge(itemIds: readonly string[]): Promise<void>;
  acknowledgeUnchanged(items: readonly CanonicalDocumentQueueItem[]): Promise<void>;
  /** Remove whatever is waiting for one document. */
  discard(target: QueueTarget): Promise<void>;
  discardDevice(datasetId: string, deviceId: string): Promise<void>;
  clear(): Promise<void>;
  getHealth(): Promise<QueueHealth>;
  setHealth(health: QueueHealth): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export function createCanonicalDocumentQueue({
  store,
  legacyStorage = () => undefined,
  now = Date.now,
  publishChange,
  publishWorkAvailable,
}: CreateCanonicalDocumentQueueOptions): CanonicalDocumentQueue {
  const listeners = new Set<() => void>();

  const publish = (workAvailable = false) => {
    publishChange?.();
    for (const listener of listeners) listener();
    if (workAvailable) publishWorkAvailable?.();
  };

  // Every step must reach `store.run` without waiting first. Steps then run in the order they
  // were called, so work queued just before a sync is part of that sync.
  const step = <T>(mode: 'r' | 'rw', work: () => Promise<T>): Promise<T> => {
    const storage = legacyStorage();
    const legacy = storage && readLegacyQueue(storage);
    if (!legacy) return store.run(mode, work);
    return store.run('rw', async () => {
      const saved = await store.getMany(legacy.items.map(item => item.id));
      await store.put(
        legacy.items.filter((item, index) => {
          const existing = saved[index];
          return !existing || existing.queuedAt < item.queuedAt;
        })
      );
      if (legacy.health && !(await store.getHealth())) await store.putHealth(legacy.health);
      // Only now is the old copy safe to remove. Keep it if another tab just added to it.
      store.afterSave(() => {
        for (const [key, value] of legacy.raw) {
          if (storage.getItem(key) === value) storage.removeItem(key);
        }
      });
      return work();
    });
  };

  const change = <T>(work: () => Promise<T>, workAvailable = false): Promise<T> =>
    step('rw', async () => {
      const result = await work();
      store.afterSave(() => publish(workAvailable));
      return result;
    });

  const loadHealth = async (): Promise<QueueHealth> =>
    (await store.getHealth()) ?? { state: 'idle', pendingWrites: 0 };

  const add = async (intents: readonly CanonicalDocumentQueueIntent[]) => {
    const items = intents.map(intent => {
      const item = {
        ...intent,
        id: createQueueItemId(intent),
        writeToken: crypto.randomUUID(),
        queuedAt: now(),
        attempts: 0,
      };
      // Backends reject undefined optional fields, which JSON drops.
      return JSON.parse(JSON.stringify(item)) as CanonicalDocumentQueueItem;
    });
    await store.put(items);
    await store.putHealth({ ...(await loadHealth()), state: 'offline' });
    return items;
  };

  const removeWhere = async (matches: (item: CanonicalDocumentQueueItem) => boolean) =>
    store.remove((await store.getAll()).filter(matches).map(item => item.id));

  return {
    enqueue: intent => change(async () => (await add([intent]))[0]!, true),
    async enqueueAll(intents, { announce = true } = {}) {
      return intents.length ? change(() => add(intents), announce) : [];
    },
    replace: (target, create) =>
      change(async () => {
        const [pending] = await store.getMany([createQueueItemId(target)]);
        return (await add([create(pending)]))[0]!;
      }, true),
    list: (filter = {}) =>
      step('r', async () =>
        (await store.getAll())
          .filter(
            item =>
              (!filter.datasetId || item.datasetId === filter.datasetId) &&
              (!filter.deviceId || item.deviceId === filter.deviceId) &&
              (!filter.documentType || item.documentType === filter.documentType)
          )
          .sort((left, right) => left.queuedAt - right.queuedAt || left.id.localeCompare(right.id))
      ),
    markAttempted: itemIds =>
      change(async () => {
        const items = (await store.getMany(itemIds)).filter(item => item !== undefined);
        await store.put(items.map(item => ({ ...item, attempts: item.attempts + 1 })));
      }),
    acknowledge: itemIds => change(() => store.remove(itemIds)),
    acknowledgeUnchanged: items =>
      change(async () => {
        const current = await store.getMany(items.map(item => item.id));
        await store.remove(
          items.filter((item, index) => sameQueuedWrite(current[index], item)).map(item => item.id)
        );
      }),
    discard: target => change(() => store.remove([createQueueItemId(target)])),
    discardDevice: (datasetId, deviceId) =>
      change(() =>
        removeWhere(item => item.datasetId === datasetId && item.deviceId === deviceId)
      ),
    clear: () => change(() => store.clear()),
    getHealth: () =>
      step('r', async () => {
        const health = await loadHealth();
        const pendingWrites = await store.count();
        return {
          ...health,
          pendingWrites,
          state:
            pendingWrites > 0 && health.state === 'idle'
              ? 'offline'
              : pendingWrites === 0 && health.state === 'healthy'
                ? 'idle'
                : health.state,
        };
      }),
    setHealth: health => change(() => store.putHealth(health)),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const browserStorage = () => (typeof window === 'undefined' ? undefined : window.localStorage);

export const canonicalDocumentQueue = createCanonicalDocumentQueue({
  store: syncQueueStore,
  legacyStorage: browserStorage,
  publishChange: () => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(CANONICAL_DOCUMENT_QUEUE_CHANGED_EVENT));
    try {
      // IndexedDB doesn't tell other tabs about changes. The `storage` event from this does.
      browserStorage()?.setItem(OTHER_TABS_SIGNAL_KEY, crypto.randomUUID());
    } catch {
      // Storage is full. Other tabs catch up the next time they read the queue.
    }
  },
  publishWorkAvailable: () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT));
    }
  },
});

export function createScoutingEntryIntent(
  { datasetId, deviceId }: RemoteSyncConnection,
  entry: ScoutingEntryBase<Record<string, unknown>>
): Extract<CanonicalDocumentQueueIntent, { documentType: 'match-scouting-entry' }> {
  return {
    datasetId,
    deviceId,
    documentId: entry.id,
    documentType: 'match-scouting-entry',
    operation: 'upsert',
    document: createScoutingEntrySyncDocumentCandidate(entry),
  };
}

export async function enqueueScoutingEntryUpsert(
  entry: ScoutingEntryBase<Record<string, unknown>>,
  rescout?: RescoutEvidence
): Promise<void> {
  const connection = loadRemoteSyncConnection();
  if (!connection || isDemoRecord(entry)) return;
  const { datasetId, deviceId } = connection;
  markRemoteSyncDocumentUnsynced(datasetId, entry.id);
  let intent: ReturnType<typeof createScoutingEntryIntent>;
  try {
    if (!shouldQueueScoutingEntryForConnection(entry, connection.eventSyncScope)) return;
    intent = createScoutingEntryIntent(connection, entry);
  } catch (error) {
    // Throwing here would undo saving the match. A broken one from an old import stays local.
    console.warn('This match cannot be shared:', error);
    return;
  }
  await canonicalDocumentQueue.replace(
    { datasetId, deviceId, documentType: 'match-scouting-entry', documentId: entry.id },
    pending => {
      const rescoutAfterRevision =
        rescout === 'keep-pending'
          ? (pending as MatchScoutingQueueItem | undefined)?.rescoutAfterRevision
          : rescout?.datasetId === datasetId &&
              rescout.deviceId === deviceId &&
              rescout.documentId === entry.id
            ? rescout.revision
            : undefined;
      return rescoutAfterRevision === undefined ? intent : { ...intent, rescoutAfterRevision };
    }
  );
}

export async function discardQueuedScoutingEntry(documentId: string): Promise<void> {
  const connection = loadRemoteSyncConnection();
  if (!connection) return;
  const { datasetId, deviceId } = connection;
  await canonicalDocumentQueue.discard({
    datasetId,
    deviceId,
    documentType: 'match-scouting-entry',
    documentId,
  });
  markRemoteSyncDocumentsSynced(datasetId, [documentId]);
}

export async function enqueuePitReportUpsert(
  report: PitScoutingEntryBase,
  { isEdit, rescout }: { isEdit: boolean; rescout?: RescoutEvidence }
): Promise<void> {
  const connection = loadRemoteSyncConnection();
  if (!connection || isDemoRecord(report)) return;
  const document = createValidPitReport(report);
  if (!document) return;
  const { datasetId, deviceId } = connection;
  const { documentId, documentType } = document;
  markRemoteSyncDocumentUnsynced(datasetId, documentId);
  if (!eventSyncScopeIncludes(connection.eventSyncScope, report.eventKey)) return;
  await canonicalDocumentQueue.replace(
    { datasetId, deviceId, documentType: 'pit-scouting-entry', documentId },
    item => {
      const pending = item as PitReportQueueItem | undefined;
      const rescoutAfterRevision =
        rescout && rescout !== 'keep-pending' && rescout.datasetId === datasetId &&
        rescout.deviceId === deviceId && rescout.documentId === documentId
          ? rescout.revision
          : pending?.rescoutAfterRevision;
      const basedOnRevision = !isEdit
        ? undefined
        : pending
          ? pending.basedOnRevision
          : loadAppliedRevision(connection, { documentType, documentId });
      return {
        datasetId,
        deviceId,
        documentId,
        documentType: 'pit-scouting-entry',
        operation: 'upsert',
        document,
        ...(rescoutAfterRevision === undefined ? {} : { rescoutAfterRevision }),
        ...(basedOnRevision === undefined ? {} : { basedOnRevision }),
      };
    }
  );
}

/** One broken report from an old import would stop every later upload, so it stays on the device. */
export function createValidPitReport(
  report: PitScoutingEntryBase
): PitReportDocumentCandidate | undefined {
  try {
    const document = createPitReportDocumentCandidate(report);
    assertCanonicalDocumentPayload(document);
    return document;
  } catch (error) {
    console.warn('This pit report cannot be shared:', error);
    return undefined;
  }
}

export async function discardQueuedPitReport(documentId: string): Promise<void> {
  const connection = loadRemoteSyncConnection();
  if (!connection) return;
  const { datasetId, deviceId } = connection;
  await canonicalDocumentQueue.discard({
    datasetId,
    deviceId,
    documentType: 'pit-scouting-entry',
    documentId,
  });
  markRemoteSyncDocumentsSynced(datasetId, [documentId]);
}

export async function enqueueScoutProfileUpsert(scoutName: string): Promise<void> {
  const connection = loadRemoteSyncConnection();
  if (!connection || !scoutName.trim() || isDemoScout(scoutName)) return;
  const identity = createCanonicalDocumentIdentity({ documentType: 'scout-profile', scoutName });
  markRemoteSyncDocumentUnsynced(connection.datasetId, `scout-profile:${identity.documentId}`);
  await canonicalDocumentQueue.enqueue({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    documentId: identity.documentId,
    documentType: 'scout-profile',
    operation: 'upsert',
    scoutName: normalizeDisplayName(scoutName),
  });
}

function createQueueItemId(item: QueueTarget): string {
  return JSON.stringify([item.datasetId, item.deviceId, item.documentType, item.documentId]);
}

/** Unsent work an older version left in `localStorage`. Undefined if there is none. */
function readLegacyQueue(storage: LegacyStorage) {
  const raw = LEGACY_STORAGE_KEYS.flatMap(key => {
    const value = storage.getItem(key);
    return value === null ? [] : [[key, value] as const];
  });
  if (!raw.length) return undefined;
  const values = new Map<string, string>(raw);
  const read = (key: string) => values.get(key) ?? null;
  const persisted = parsePersistedState(read(LEGACY_QUEUE_KEY));
  const newest = new Map<string, CanonicalDocumentQueueItem>();
  for (const item of [
    ...(persisted?.items ?? []),
    ...parseLegacyScoutingQueue(read(LEGACY_SCOUTING_QUEUE_KEY)),
    ...parseLegacyScoutProfileQueue(read(LEGACY_SCOUT_PROFILE_QUEUE_KEY)),
  ]) {
    const id = createQueueItemId(item);
    const existing = newest.get(id);
    if (!existing || item.queuedAt >= existing.queuedAt) newest.set(id, { ...item, id });
  }
  return {
    raw,
    items: [...newest.values()],
    health: persisted?.health ?? parseQueueHealth(read(LEGACY_QUEUE_HEALTH_KEY)) ?? undefined,
  };
}

function parsePersistedState(
  raw: string | null
): { items: CanonicalDocumentQueueItem[]; health: QueueHealth } | null {
  const parsed = parseJson(raw);
  if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.items)) return null;
  return {
    items: parsed.items.filter(isCanonicalDocumentQueueItem),
    health: isQueueHealth(parsed.health) ? parsed.health : { state: 'idle', pendingWrites: 0 },
  };
}

function parseLegacyScoutingQueue(raw: string | null): MatchScoutingQueueItem[] {
  const parsed = parseJson(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap(value => {
    if (
      !isRecord(value) ||
      typeof value.datasetId !== 'string' ||
      typeof value.deviceId !== 'string' ||
      typeof value.documentId !== 'string' ||
      value.operation !== 'upsert' ||
      typeof value.queuedAt !== 'number' ||
      typeof value.attempts !== 'number' ||
      !isRecord(value.document)
    ) {
      return [];
    }
    return [
      {
        id: '',
        datasetId: value.datasetId,
        deviceId: value.deviceId,
        documentId: value.documentId,
        documentType: 'match-scouting-entry',
        operation: value.operation,
        queuedAt: value.queuedAt,
        attempts: value.attempts,
        document: value.document as ScoutingDocumentCandidate,
      },
    ];
  });
}

function parseLegacyScoutProfileQueue(raw: string | null): ScoutProfileQueueItem[] {
  const parsed = parseJson(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap(value => {
    if (
      !isRecord(value) ||
      typeof value.datasetId !== 'string' ||
      typeof value.deviceId !== 'string' ||
      typeof value.documentId !== 'string' ||
      typeof value.scoutName !== 'string' ||
      typeof value.queuedAt !== 'number' ||
      typeof value.attempts !== 'number'
    ) {
      return [];
    }
    return [
      {
        id: '',
        datasetId: value.datasetId,
        deviceId: value.deviceId,
        documentId: value.documentId,
        documentType: 'scout-profile',
        operation: 'upsert',
        scoutName: value.scoutName,
        queuedAt: value.queuedAt,
        attempts: value.attempts,
      },
    ];
  });
}

function parseQueueHealth(raw: string | null): QueueHealth | null {
  const parsed = parseJson(raw);
  return isQueueHealth(parsed) ? parsed : null;
}

function isCanonicalDocumentQueueItem(value: unknown): value is CanonicalDocumentQueueItem {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    (value.writeToken !== undefined && typeof value.writeToken !== 'string') ||
    typeof value.datasetId !== 'string' ||
    typeof value.deviceId !== 'string' ||
    typeof value.documentId !== 'string' ||
    typeof value.queuedAt !== 'number' ||
    typeof value.attempts !== 'number'
  )
    return false;
  return value.documentType === 'match-scouting-entry' ||
    value.documentType === 'pit-scouting-entry'
    ? value.operation === 'upsert' && isRecord(value.document)
    : value.documentType === 'scout-profile' &&
        value.operation === 'upsert' &&
        typeof value.scoutName === 'string';
}

function isQueueHealth(value: unknown): value is QueueHealth {
  return (
    isRecord(value) &&
    ['idle', 'healthy', 'offline', 'blocked', 'error'].includes(String(value.state)) &&
    typeof value.pendingWrites === 'number' &&
    (value.lastSuccessfulSyncAt === undefined || typeof value.lastSuccessfulSyncAt === 'number') &&
    (value.blockedReason === undefined || typeof value.blockedReason === 'string')
  );
}

function parseJson(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function normalizeDisplayName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
