import { stableJsonStringify } from './portableDatasetRecoveryProtocol';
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

function appliedKey({ datasetId, deviceId }: RemoteSyncConnection, target: Target) {
  return (
    'maneuver.remoteSync.applied.' +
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

async function payloadDigest(payload: unknown) {
  if (!globalThis.crypto?.subtle) return;
  const bytes = new TextEncoder().encode(stableJsonStringify(payload));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function rememberAppliedDocument(
  connection: RemoteSyncConnection,
  document: CanonicalSyncDocument
) {
  const key = appliedKey(connection, document);
  const { revision, tombstone } = document;
  const digest = tombstone ? undefined : await payloadDigest(document.payload);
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
  return !!previous?.payloadDigest && previous.payloadDigest === (await payloadDigest(local));
}

export interface MatchRescout {
  datasetId: string;
  deviceId: string;
  documentId: string;
  revision: number;
}

/**
 * A newly scouted match names the deletion it replaces. An edit to that report before
 * it uploads keeps whatever the pending write already had. It never gains new evidence.
 */
export type RescoutEvidence = MatchRescout | 'keep-pending';

/** Capture before the first asynchronous save. Imports and scope replay never call this. */
export function captureMatchRescout(documentId: string): MatchRescout | undefined {
  const connection = loadRemoteSyncConnection();
  if (!connection) return;
  const applied = appliedDocument(
    appliedKey(connection, { documentType: 'match-scouting-entry', documentId })
  );
  if (!applied?.tombstone) return;
  const { datasetId, deviceId } = connection;
  return { datasetId, deviceId, documentId, revision: applied.revision };
}

export function isRemoteSyncDocumentKnownSynced(datasetId: string, documentId: string): boolean {
  return loadSyncedDocumentIds(datasetId).has(documentId);
}

export function markRemoteSyncDocumentsSynced(datasetId: string, documentIds: string[]): void {
  const syncedDocumentIds = loadSyncedDocumentIds(datasetId);
  documentIds.forEach(documentId => syncedDocumentIds.add(documentId));
  saveSyncedDocumentIds(datasetId, syncedDocumentIds);
}

export function markRemoteSyncDocumentUnsynced(datasetId: string, documentId: string): void {
  const syncedDocumentIds = loadSyncedDocumentIds(datasetId);
  syncedDocumentIds.delete(documentId);
  saveSyncedDocumentIds(datasetId, syncedDocumentIds);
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
