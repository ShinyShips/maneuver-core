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

export const CANONICAL_DOCUMENT_QUEUE_STORAGE_KEY = 'maneuver.remoteSync.canonicalDocumentQueue';
export const CANONICAL_DOCUMENT_QUEUE_CHANGED_EVENT = 'remoteSyncQueueChanged';
export const CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT = 'remoteSyncQueueWorkAvailable';

const LEGACY_SCOUTING_QUEUE_KEY = 'maneuver.remoteSync.scoutingQueue';
const LEGACY_SCOUT_PROFILE_QUEUE_KEY = 'maneuver.remoteSync.scoutProfileQueue';
const LEGACY_QUEUE_HEALTH_KEY = 'maneuver.remoteSync.queueHealth';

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

interface PersistedCanonicalDocumentQueue {
  version: 1;
  items: CanonicalDocumentQueueItem[];
  health: QueueHealth;
}

interface QueueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CreateCanonicalDocumentQueueOptions {
  storage: QueueStorage;
  now?: () => number;
  publishChange?: () => void;
  publishWorkAvailable?: () => void;
}

export interface CanonicalDocumentQueue {
  enqueue(intent: CanonicalDocumentQueueIntent): CanonicalDocumentQueueItem;
  /** Save every intent in one write, or none if the browser's storage is full. */
  enqueueAll(intents: readonly CanonicalDocumentQueueIntent[]): CanonicalDocumentQueueItem[];
  list(filter?: CanonicalDocumentQueueFilter): CanonicalDocumentQueueItem[];
  markAttempted(itemIds: readonly string[]): void;
  acknowledge(itemIds: readonly string[]): void;
  acknowledgeUnchanged(items: readonly CanonicalDocumentQueueItem[]): void;
  discardDevice(datasetId: string, deviceId: string): void;
  getHealth(): QueueHealth;
  setHealth(health: QueueHealth): void;
  subscribe(listener: () => void): () => void;
}

export function createCanonicalDocumentQueue(
  options: CreateCanonicalDocumentQueueOptions
): CanonicalDocumentQueue {
  const now = options.now ?? Date.now;
  const listeners = new Set<() => void>();

  const publishChange = () => {
    options.publishChange?.();
    for (const listener of listeners) listener();
  };

  const save = (state: PersistedCanonicalDocumentQueue, workAvailable = false) => {
    const normalized = normalizeState(state);
    options.storage.setItem(CANONICAL_DOCUMENT_QUEUE_STORAGE_KEY, JSON.stringify(normalized));
    publishChange();
    if (workAvailable) options.publishWorkAvailable?.();
  };

  const load = (): PersistedCanonicalDocumentQueue => {
    const persisted = parsePersistedState(
      options.storage.getItem(CANONICAL_DOCUMENT_QUEUE_STORAGE_KEY)
    );
    const legacyScoutingRaw = options.storage.getItem(LEGACY_SCOUTING_QUEUE_KEY);
    const legacyProfilesRaw = options.storage.getItem(LEGACY_SCOUT_PROFILE_QUEUE_KEY);
    const legacyHealthRaw = options.storage.getItem(LEGACY_QUEUE_HEALTH_KEY);
    const hasLegacyState =
      legacyScoutingRaw !== null || legacyProfilesRaw !== null || legacyHealthRaw !== null;

    const state = normalizeState({
      version: 1,
      items: mergeItems([
        ...(persisted?.items ?? []),
        ...parseLegacyScoutingQueue(legacyScoutingRaw),
        ...parseLegacyScoutProfileQueue(legacyProfilesRaw),
      ]),
      health: persisted?.health ??
        parseQueueHealth(legacyHealthRaw) ?? {
          state: 'idle',
          pendingWrites: 0,
        },
    });

    if (hasLegacyState) {
      options.storage.setItem(CANONICAL_DOCUMENT_QUEUE_STORAGE_KEY, JSON.stringify(state));
      options.storage.removeItem(LEGACY_SCOUTING_QUEUE_KEY);
      options.storage.removeItem(LEGACY_SCOUT_PROFILE_QUEUE_KEY);
      options.storage.removeItem(LEGACY_QUEUE_HEALTH_KEY);
    }

    return state;
  };

  const enqueueAll: CanonicalDocumentQueue['enqueueAll'] = intents => {
    if (!intents.length) return [];
    const state = load();
    const items = intents.map(
      intent =>
        ({
          ...intent,
          id: createQueueItemId(intent),
          writeToken: crypto.randomUUID(),
          queuedAt: now(),
          attempts: 0,
        }) as CanonicalDocumentQueueItem
    );
    state.items = mergeItems([...state.items, ...items]);
    state.health = { ...state.health, state: 'offline', pendingWrites: state.items.length };
    save(state, true);
    return items;
  };

  return {
    enqueue: intent => enqueueAll([intent])[0]!,
    enqueueAll,
    list(filter = {}) {
      return load().items.filter(
        item =>
          (!filter.datasetId || item.datasetId === filter.datasetId) &&
          (!filter.deviceId || item.deviceId === filter.deviceId) &&
          (!filter.documentType || item.documentType === filter.documentType)
      );
    },
    markAttempted(itemIds) {
      const ids = new Set(itemIds);
      const state = load();
      state.items = state.items.map(item =>
        ids.has(item.id) ? { ...item, attempts: item.attempts + 1 } : item
      );
      save(state);
    },
    acknowledge(itemIds) {
      const ids = new Set(itemIds);
      const state = load();
      state.items = state.items.filter(item => !ids.has(item.id));
      save(state);
    },
    acknowledgeUnchanged(items) {
      const acknowledged = new Map(items.map(item => [item.id, item]));
      const state = load();
      state.items = state.items.filter(item => !sameQueuedWrite(acknowledged.get(item.id), item));
      save(state);
    },
    discardDevice(datasetId, deviceId) {
      const state = load();
      state.items = state.items.filter(
        item => item.datasetId !== datasetId || item.deviceId !== deviceId
      );
      save(state);
    },
    getHealth() {
      const state = load();
      const pendingWrites = state.items.length;
      return {
        ...state.health,
        pendingWrites,
        state:
          pendingWrites > 0 && state.health.state === 'idle'
            ? 'offline'
            : pendingWrites === 0 && state.health.state === 'healthy'
              ? 'idle'
              : state.health.state,
      };
    },
    setHealth(health) {
      const state = load();
      state.health = { ...health, pendingWrites: state.items.length };
      save(state);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const browserStorage: QueueStorage = {
  getItem: key => (typeof window === 'undefined' ? null : window.localStorage.getItem(key)),
  setItem: (key, value) => {
    if (typeof window !== 'undefined') window.localStorage.setItem(key, value);
  },
  removeItem: key => {
    if (typeof window !== 'undefined') window.localStorage.removeItem(key);
  },
};

export const canonicalDocumentQueue = createCanonicalDocumentQueue({
  storage: browserStorage,
  publishChange: () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(CANONICAL_DOCUMENT_QUEUE_CHANGED_EVENT));
    }
  },
  publishWorkAvailable: () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT));
    }
  },
});

export function enqueueScoutingEntryUpsert(
  entry: ScoutingEntryBase<Record<string, unknown>>,
  rescout?: RescoutEvidence
): void {
  const connection = loadRemoteSyncConnection();
  if (!connection) return;
  markRemoteSyncDocumentUnsynced(connection.datasetId, entry.id);
  if (!shouldQueueScoutingEntryForConnection(entry, connection.eventSyncScope)) return;
  const rescoutAfterRevision = resolveRescoutRevision(connection, entry.id, rescout);
  canonicalDocumentQueue.enqueue({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    documentId: entry.id,
    documentType: 'match-scouting-entry',
    operation: 'upsert',
    document: createScoutingEntrySyncDocumentCandidate(entry),
    ...(rescoutAfterRevision === undefined ? {} : { rescoutAfterRevision }),
  });
}

function resolveRescoutRevision(
  { datasetId, deviceId }: RemoteSyncConnection,
  documentId: string,
  rescout?: RescoutEvidence
): number | undefined {
  if (rescout === 'keep-pending') {
    const pending = canonicalDocumentQueue
      .list({ datasetId, deviceId, documentType: 'match-scouting-entry' })
      .find(item => item.documentId === documentId) as MatchScoutingQueueItem | undefined;
    return pending?.rescoutAfterRevision;
  }
  return rescout?.datasetId === datasetId &&
    rescout.deviceId === deviceId &&
    rescout.documentId === documentId
    ? rescout.revision
    : undefined;
}

export function discardQueuedScoutingEntry(documentId: string): void {
  const connection = loadRemoteSyncConnection();
  if (!connection) return;
  const queued = canonicalDocumentQueue.list({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    documentType: 'match-scouting-entry',
  });
  canonicalDocumentQueue.acknowledge(
    queued.filter(item => item.documentId === documentId).map(item => item.id)
  );
  markRemoteSyncDocumentsSynced(connection.datasetId, [documentId]);
}

export function enqueuePitReportUpsert(
  report: PitScoutingEntryBase,
  { isEdit, rescout }: { isEdit: boolean; rescout?: RescoutEvidence }
): void {
  const connection = loadRemoteSyncConnection();
  if (!connection) return;
  const document = createValidPitReport(report);
  if (!document) return;
  const { datasetId, deviceId } = connection;
  const { documentId, documentType } = document;
  markRemoteSyncDocumentUnsynced(datasetId, documentId);
  if (!eventSyncScopeIncludes(connection.eventSyncScope, report.eventKey)) return;
  const pending = canonicalDocumentQueue
    .list({ datasetId, deviceId, documentType: 'pit-scouting-entry' })
    .find(item => item.documentId === documentId) as PitReportQueueItem | undefined;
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
  canonicalDocumentQueue.enqueue({
    datasetId,
    deviceId,
    documentId,
    documentType: 'pit-scouting-entry',
    operation: 'upsert',
    document,
    ...(rescoutAfterRevision === undefined ? {} : { rescoutAfterRevision }),
    ...(basedOnRevision === undefined ? {} : { basedOnRevision }),
  });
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

export function discardQueuedPitReport(documentId: string): void {
  const connection = loadRemoteSyncConnection();
  if (!connection) return;
  const { datasetId, deviceId } = connection;
  canonicalDocumentQueue.acknowledge(
    canonicalDocumentQueue
      .list({ datasetId, deviceId, documentType: 'pit-scouting-entry' })
      .filter(item => item.documentId === documentId)
      .map(item => item.id)
  );
  markRemoteSyncDocumentsSynced(datasetId, [documentId]);
}

export function enqueueScoutProfileUpsert(scoutName: string): void {
  const connection = loadRemoteSyncConnection();
  if (!connection || !scoutName.trim()) return;
  const identity = createCanonicalDocumentIdentity({ documentType: 'scout-profile', scoutName });
  markRemoteSyncDocumentUnsynced(connection.datasetId, `scout-profile:${identity.documentId}`);
  canonicalDocumentQueue.enqueue({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    documentId: identity.documentId,
    documentType: 'scout-profile',
    operation: 'upsert',
    scoutName: normalizeDisplayName(scoutName),
  });
}

function normalizeState(state: PersistedCanonicalDocumentQueue): PersistedCanonicalDocumentQueue {
  const items = mergeItems(state.items);
  return { ...state, items, health: { ...state.health, pendingWrites: items.length } };
}

function mergeItems(items: CanonicalDocumentQueueItem[]): CanonicalDocumentQueueItem[] {
  const merged = new Map<string, CanonicalDocumentQueueItem>();
  for (const item of items) {
    const key = createQueueItemId(item);
    const normalized = { ...item, id: key };
    const existing = merged.get(key);
    if (!existing || normalized.queuedAt >= existing.queuedAt) merged.set(key, normalized);
  }
  return [...merged.values()].sort(
    (left, right) => left.queuedAt - right.queuedAt || left.id.localeCompare(right.id)
  );
}

function createQueueItemId(
  item: Pick<CanonicalDocumentQueueItem, 'datasetId' | 'deviceId' | 'documentType' | 'documentId'>
): string {
  return JSON.stringify([item.datasetId, item.deviceId, item.documentType, item.documentId]);
}

function parsePersistedState(raw: string | null): PersistedCanonicalDocumentQueue | null {
  const parsed = parseJson(raw);
  if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.items)) return null;
  return {
    version: 1,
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
