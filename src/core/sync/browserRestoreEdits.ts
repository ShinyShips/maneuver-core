import { stableJsonStringify } from './portableDatasetRecoveryProtocol';
import { canonicalDocumentQueue } from './canonicalDocumentQueue';
import { getScoutProfileSyncPort } from './scoutProfileSyncPort';
import type { RemoteSyncConnection } from './remoteSyncConnection';
import type { CanonicalSyncChange, JoinedDatasetClient, CanonicalDocumentType } from './types';

interface PreservedEdit {
  token: string;
  documentType: CanonicalDocumentType;
  submissionId?: string;
  sent?: boolean;
  scopeKey?: string;
  documentId: string;
  cursor: number;
  local: unknown;
  restored: unknown;
}

export const preservedEditsChanged = 'maneuver:preserved-edits';
function storageKey(datasetId: string, deviceId: string) {
  return 'maneuver.remoteSync.restoreEdits.' + JSON.stringify([datasetId, deviceId]);
}

export function loadPreservedEdits(datasetId: string, deviceId: string): PreservedEdit[] {
  const raw = window.localStorage.getItem(storageKey(datasetId, deviceId));
  if (raw === null) return [];
  const saved = JSON.parse(raw);
  if (!Array.isArray(saved))
    throw new Error('Cannot read saved offline edits. Keep this device’s data and retry.');
  return saved;
}

// Persist the local intent before the authoritative replacement can overwrite it.
// If storage fails, leave the queue and cursor untouched for the next sync.
export async function preserveBrowserRestoreEdit(
  connection: RemoteSyncConnection,
  change: CanonicalSyncChange
) {
  const { datasetId, deviceId } = connection;
  const { documentType, documentId, cursor, document } = change;
  const pending = canonicalDocumentQueue
    .list({ datasetId, deviceId })
    .filter(item => item.documentType === documentType && item.documentId === documentId);
  for (const item of pending) {
    const token = JSON.stringify([item.id, item.writeToken, item.queuedAt, cursor]);
    const local =
      item.documentType === 'match-scouting-entry'
        ? item.document.payload
        : await getScoutProfileSyncPort().loadProfile(item.scoutName);
    const edits = loadPreservedEdits(datasetId, deviceId);
    if (edits.some(edit => edit.token === token)) continue;
    if (local === undefined)
      throw new Error('Cannot save the pending profile before restoring. Retry sync.');
    const restored = document.tombstone ? null : document.payload;
    if (stableJsonStringify(local) === stableJsonStringify(restored)) continue;
    edits.push({
      token,
      documentType,
      documentId,
      cursor,
      local,
      restored,
      submissionId: crypto.randomUUID(),
      scopeKey: item.documentType === 'match-scouting-entry' ? item.document.scopeKey : undefined,
    });
    window.localStorage.setItem(storageKey(datasetId, deviceId), JSON.stringify(edits));
    window.dispatchEvent(new Event(preservedEditsChanged));
  }
  return pending;
}

export async function submitPreservedEdits(
  connection: RemoteSyncConnection,
  client: JoinedDatasetClient
) {
  if (!client.submitRestoreEdit) return;
  const { datasetId, deviceId } = connection;
  const key = storageKey(datasetId, deviceId);
  for (const edit of loadPreservedEdits(datasetId, deviceId)) {
    if (edit.sent) continue;
    // Persist an ID before sending, including for edits from earlier clients.
    if (!edit.submissionId) {
      const entries = loadPreservedEdits(datasetId, deviceId);
      const saved = entries.find(row => row.token === edit.token);
      if (!saved) continue;
      saved.submissionId ??= crypto.randomUUID();
      edit.submissionId = saved.submissionId;
      window.localStorage.setItem(key, JSON.stringify(entries));
    }
    const scope =
      edit.scopeKey ?? (edit.local as { eventKey?: string })?.eventKey?.trim().toLowerCase();
    await client.submitRestoreEdit(datasetId, deviceId, {
      submissionId: edit.submissionId,
      documentId: edit.documentId,
      documentType: edit.documentType,
      ...(scope ? { scopeKey: scope } : {}),
      payload: edit.local,
    });
    const entries = loadPreservedEdits(datasetId, deviceId);
    const saved = entries.find(row => row.submissionId === edit.submissionId);
    if (saved) {
      saved.sent = true;
      window.localStorage.setItem(key, JSON.stringify(entries));
      window.dispatchEvent(new Event(preservedEditsChanged));
    }
  }
}
