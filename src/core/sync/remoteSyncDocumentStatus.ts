import { stableJsonStringify } from './portableDatasetRestorePlan';
import { loadRemoteSyncConnection, type RemoteSyncConnection } from './remoteSyncConnection';
import type { CanonicalSyncDocument } from './types';

const STATUS_STORAGE_PREFIX = 'maneuver.remoteSync.syncedDocuments';

type Target = Pick<CanonicalSyncDocument, 'documentType' | 'documentId'>;
interface AppliedDocument {
  revision: number;
  tombstone: boolean;
  // Retain a fingerprint, never a second copy of the deleted report.
  payloadDigest?: string;
}

const APPLIED_STORAGE_PREFIX = 'maneuver.remoteSync.applied.';

function appliedKey({ datasetId, deviceId }: RemoteSyncConnection, target: Target) {
  return (
    APPLIED_STORAGE_PREFIX +
    JSON.stringify([datasetId, deviceId, target.documentType, target.documentId])
  );
}

function appliedDocument(key: string): AppliedDocument | undefined {
  const raw = window.localStorage.getItem(key);
  if (!raw) return;
  try {
    const value = JSON.parse(raw);
    if (
      Number.isSafeInteger(value?.revision) &&
      value.revision > 0 &&
      typeof value.tombstone === 'boolean'
    )
      return value;
  } catch {
    // Missing or unreadable evidence cannot authorize a rescout.
  }
  return undefined;
}

async function payloadDigest(
  documentType: CanonicalSyncDocument['documentType'],
  payload: unknown
) {
  if (!globalThis.crypto?.subtle) return;
  // Photos sync separately, so a different photo doesn't make a pit report different.
  const content =
    documentType === 'pit-scouting-entry' && payload && typeof payload === 'object'
      ? { ...payload, robotPhotoId: undefined }
      : payload;
  const bytes = new TextEncoder().encode(stableJsonStringify(content));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function rememberAppliedDocument(
  connection: RemoteSyncConnection,
  document: CanonicalSyncDocument
) {
  const key = appliedKey(connection, document);
  const { revision, tombstone } = document;
  const digest = tombstone ? undefined : await payloadDigest(document.documentType, document.payload);
  const previous = appliedDocument(key);
  if (previous && previous.revision >= revision) return;
  window.localStorage.setItem(
    key,
    JSON.stringify({
      revision,
      tombstone,
      payloadDigest: tombstone ? previous?.payloadDigest : digest,
    })
  );
}

export async function isAppliedCopy(
  connection: RemoteSyncConnection,
  document: CanonicalSyncDocument,
  local: unknown
) {
  const previous = appliedDocument(appliedKey(connection, document));
  return !!previous?.payloadDigest && previous.payloadDigest === (await payloadDigest(document.documentType, local));
}

export interface Rescout {
  datasetId: string;
  deviceId: string;
  documentId: string;
  revision: number;
}

/**
 * A newly scouted report names the deletion it replaces. An edit to that report before
 * it uploads keeps whatever the pending write already had. It never gains new evidence.
 */
export type RescoutEvidence = Rescout | 'keep-pending';

/** Capture before the first asynchronous save. Imports and scope replay never call this. */
export function captureRescout(
  documentId: string,
  documentType: 'match-scouting-entry' | 'pit-scouting-entry' = 'match-scouting-entry'
): Rescout | undefined {
  const connection = loadRemoteSyncConnection();
  if (!connection) return;
  const applied = appliedDocument(appliedKey(connection, { documentType, documentId }));
  if (!applied?.tombstone) return;
  const { datasetId, deviceId } = connection;
  return { datasetId, deviceId, documentId, revision: applied.revision };
}

/** The team version this device's copy came from. Undefined if it was deleted or never received. */
export function loadAppliedRevision(
  connection: RemoteSyncConnection,
  target: Target
): number | undefined {
  const applied = appliedDocument(appliedKey(connection, target));
  return applied?.tombstone ? undefined : applied?.revision;
}

/** The latest team version this device has seen, including a deletion. 0 if it has seen none. */
export function loadSeenRevision(connection: RemoteSyncConnection, target: Target): number {
  return appliedDocument(appliedKey(connection, target))?.revision ?? 0;
}

export function isRemoteSyncDocumentKnownSynced(datasetId: string, documentId: string): boolean {
  return loadSyncedDocumentIds(datasetId).has(documentId);
}

export interface LocalCopyHistory {
  /** Received from, or sent to, a different team space. */
  sharedElsewhere: boolean;
  /** This space already has this exact content, or no evidence shows that it changed. */
  alreadyShared: boolean;
}

/** Read the saved sync history once, across every space and device identity in this browser. */
export function createLocalCopyHistory(datasetId: string) {
  const elsewhere = new Set<string>();
  const synced = loadSyncedDocumentIds(datasetId);
  const digests = new Map<string, Set<string>>();
  const statusId = (documentType: unknown, documentId: unknown) =>
    documentType === 'scout-profile' ? `scout-profile:${documentId}` : String(documentId);
  const storage = window.localStorage;
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? '');
  for (const key of keys) {
    if (key.startsWith(STATUS_STORAGE_PREFIX + '.')) {
      const id = key.slice(STATUS_STORAGE_PREFIX.length + 1);
      if (id !== datasetId) loadSyncedDocumentIds(id).forEach(value => elsewhere.add(value));
    } else if (key.startsWith(APPLIED_STORAGE_PREFIX)) {
      let parts: unknown;
      try {
        parts = JSON.parse(key.slice(APPLIED_STORAGE_PREFIX.length));
      } catch {
        continue;
      }
      if (!Array.isArray(parts)) continue;
      const [appliedDatasetId, , documentType, documentId] = parts;
      const id = statusId(documentType, documentId);
      if (appliedDatasetId !== datasetId) {
        elsewhere.add(id);
        continue;
      }
      const digest = appliedDocument(key)?.payloadDigest;
      if (digest) digests.set(id, (digests.get(id) ?? new Set()).add(digest));
    }
  }

  return async ({
    documentType,
    documentId,
    payload,
  }: Target & { payload: unknown }): Promise<LocalCopyHistory> => {
    const id = statusId(documentType, documentId);
    const known = digests.get(id);
    const matches = !!known?.has((await payloadDigest(documentType, payload)) ?? '');
    return {
      sharedElsewhere: elsewhere.has(id),
      alreadyShared: matches || (synced.has(id) && !known),
    };
  };
}

export function markRemoteSyncDocumentsSynced(datasetId: string, documentIds: string[]): void {
  const syncedDocumentIds = loadSyncedDocumentIds(datasetId);
  documentIds.forEach(documentId => syncedDocumentIds.add(documentId));
  saveSyncedDocumentIds(datasetId, syncedDocumentIds);
}

export function markRemoteSyncDocumentUnsynced(datasetId: string, documentId: string): void {
  const syncedDocumentIds = loadSyncedDocumentIds(datasetId);
  // Runs while a match is being saved, so don't write to a full localStorage without a reason.
  if (syncedDocumentIds.delete(documentId)) saveSyncedDocumentIds(datasetId, syncedDocumentIds);
}

export function forgetRemoteSyncDocuments(datasetId: string, documentIds: string[]): void {
  const syncedDocumentIds = loadSyncedDocumentIds(datasetId);
  documentIds.forEach(documentId => syncedDocumentIds.delete(documentId));
  saveSyncedDocumentIds(datasetId, syncedDocumentIds);
}

function loadSyncedDocumentIds(datasetId: string): Set<string> {
  if (typeof window === 'undefined') {
    return new Set();
  }

  const stored = window.localStorage.getItem(getStatusStorageKey(datasetId));

  if (!stored) {
    return new Set();
  }

  try {
    const parsed = JSON.parse(stored);
    return new Set(Array.isArray(parsed) ? parsed.filter(value => typeof value === 'string') : []);
  } catch {
    return new Set();
  }
}

function saveSyncedDocumentIds(datasetId: string, documentIds: Set<string>): void {
  if (typeof window === 'undefined') {
    return;
  }

  window.localStorage.setItem(getStatusStorageKey(datasetId), JSON.stringify([...documentIds]));
}

function getStatusStorageKey(datasetId: string): string {
  return `${STATUS_STORAGE_PREFIX}.${datasetId}`;
}
