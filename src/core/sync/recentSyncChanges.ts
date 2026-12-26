import type { RemoteSyncConnection } from './remoteSyncConnection';
import { describeTeamRecord } from './teamRecordDescription';
import type { CanonicalDocumentType, CanonicalSyncDocument, JoinedDeviceSummary } from './types';

const STORAGE_KEY = 'maneuver.remoteSync.recentChanges';
const MAX_CHANGES = 50;
/** Joining, a restore or a long time offline can bring in hundreds. Those become one line. */
const MAX_LISTED_PER_DOWNLOAD = 25;
/** A report changes again when its photo finishes uploading. Show that as one change. */
const COMBINE_WITHIN_MS = 5 * 60_000;

export const RECENT_SYNC_CHANGES_EVENT = 'maneuver:recent-sync-changes';

export interface RecentSyncRecordChange {
  kind: 'sent' | 'received';
  action: 'added' | 'updated' | 'deleted';
  /** When this device sent or received it. */
  at: number;
  documentType: CanonicalDocumentType;
  documentId: string;
  title: string;
  eventKey?: string;
  /** The device that made the change. */
  deviceId: string;
}

export interface RecentSyncDownload {
  kind: 'download';
  at: number;
  count: number;
}

export type RecentSyncChange = RecentSyncRecordChange | RecentSyncDownload;

export interface RecentSyncChanges {
  /** Newest first. */
  changes: RecentSyncChange[];
  /** Saved so names still show while offline. */
  deviceNames: Record<string, string>;
}

type Device = Pick<RemoteSyncConnection, 'datasetId' | 'deviceId'>;

/** What this device recently sent and received. Only for display: sync never depends on it. */
export function loadRecentSyncChanges({ datasetId, deviceId }: Device): RecentSyncChanges {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (saved?.datasetId === datasetId && saved.deviceId === deviceId) {
      return { changes: saved.changes ?? [], deviceNames: saved.deviceNames ?? {} };
    }
  } catch {
    // Start a new list if the saved one can't be read.
  }
  return { changes: [], deviceNames: {} };
}

/** `documents` are oldest first. */
export function recordSentChanges(device: Device, documents: readonly CanonicalSyncDocument[]) {
  addChanges(
    device,
    documents.map(document => describeChange('sent', document))
  );
}

/** Builds the list for one download. Add each change, oldest first, then save once at the end. */
export function collectReceivedChanges(device: Device) {
  const listed: RecentSyncRecordChange[] = [];
  const records = new Set<string>();
  let total = 0;
  return {
    add(document: CanonicalSyncDocument) {
      total += 1;
      records.add(`${document.documentType}:${document.documentId}`);
      if (total > MAX_LISTED_PER_DOWNLOAD) return;
      // This device's own change comes back here if the reply to its upload was lost.
      const isOwn = document.updatedByDeviceId === device.deviceId;
      listed.push(describeChange(isOwn ? 'sent' : 'received', document));
    },
    save() {
      addChanges(
        device,
        total > MAX_LISTED_PER_DOWNLOAD
          ? [{ kind: 'download', at: Date.now(), count: records.size }]
          : listed
      );
    },
  };
}

export function rememberDeviceNames(device: Device, devices: readonly JoinedDeviceSummary[]) {
  const recent = loadRecentSyncChanges(device);
  const deviceNames = {
    // Keep the names of devices that have since disconnected.
    ...recent.deviceNames,
    ...Object.fromEntries(devices.map(row => [row.deviceId, row.displayName])),
  };
  if (JSON.stringify(deviceNames) === JSON.stringify(recent.deviceNames)) return;
  save(device, { ...recent, deviceNames });
}

export function clearRecentSyncChanges(): void {
  window.localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new Event(RECENT_SYNC_CHANGES_EVENT));
}

function describeChange(
  kind: RecentSyncRecordChange['kind'],
  document: CanonicalSyncDocument
): RecentSyncRecordChange {
  const { title, event } = describeTeamRecord({
    ...document,
    payload: document.payload ?? readDocumentId(document),
  });
  return {
    kind,
    action: document.tombstone ? 'deleted' : document.revision === 1 ? 'added' : 'updated',
    at: Date.now(),
    documentType: document.documentType,
    documentId: document.documentId,
    title,
    ...(event ? { eventKey: event } : {}),
    deviceId: document.updatedByDeviceId,
  };
}

/** A deleted record has no contents left, but its ID says which report it was. */
function readDocumentId({ documentType, documentId }: CanonicalSyncDocument) {
  if (documentType === 'pit-scouting-entry') {
    return { teamNumber: documentId.split(':').pop() };
  }
  const [, matchKey, teamNumber, allianceColor] = documentId.split('::');
  return allianceColor ? { matchKey, teamNumber, allianceColor } : null;
}

function addChanges(device: Device, added: RecentSyncChange[]) {
  if (!added.length) return;
  const recent = loadRecentSyncChanges(device);
  const changes = combineRepeats([...added.reverse(), ...recent.changes]);
  save(device, { ...recent, changes: changes.slice(0, MAX_CHANGES) });
}

/** Leaves out repeats, so a few busy records don't fill the list. `changes` are newest first. */
function combineRepeats(changes: RecentSyncChange[]): RecentSyncChange[] {
  const newer = new Map<string, RecentSyncRecordChange>();
  const combined: RecentSyncChange[] = [];
  for (const change of changes) {
    if (change.kind === 'download') {
      combined.push(change);
      continue;
    }
    const key = `${change.documentType}:${change.documentId}`;
    const next = newer.get(key);
    // Scout profiles change with almost every report, so only list the latest change to each.
    if (next && change.documentType === 'scout-profile') continue;
    if (next && isSameEdit(change, next)) {
      if (change.action === 'added') next.action = 'added';
      continue;
    }
    const line = { ...change };
    newer.set(key, line);
    combined.push(line);
  }
  return combined;
}

function isSameEdit(older: RecentSyncRecordChange, newer: RecentSyncRecordChange): boolean {
  return (
    older.kind === newer.kind &&
    older.deviceId === newer.deviceId &&
    older.action !== 'deleted' &&
    newer.action === 'updated' &&
    newer.at - older.at < COMBINE_WITHIN_MS
  );
}

function save({ datasetId, deviceId }: Device, recent: RecentSyncChanges) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ datasetId, deviceId, ...recent }));
  } catch (error) {
    // Full storage must not stop a sync.
    console.warn('Recent changes could not be saved:', error);
    return;
  }
  window.dispatchEvent(new Event(RECENT_SYNC_CHANGES_EVENT));
}
