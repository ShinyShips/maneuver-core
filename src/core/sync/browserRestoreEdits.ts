import { stableJsonStringify } from './portableDatasetRestorePlan';
import {
  canonicalDocumentQueue,
  sameQueuedWrite,
  type CanonicalDocumentQueueItem,
} from './canonicalDocumentQueue';
import { getScoutProfileSyncPort } from './scoutProfileSyncPort';
import {
  isAppliedCopy,
  markRemoteSyncDocumentsSynced,
  rememberAppliedDocument,
} from './remoteSyncDocumentStatus';
import type { RemoteSyncConnection } from './remoteSyncConnection';
import type { CanonicalSyncDocument, JoinedDatasetClient, CanonicalDocumentType } from './types';
import type { ScoutProfileSyncPayload } from './scoutProfileDocuments';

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

// Save the device's unsent edit for review before the team's version overwrites it.
// If storage fails, leave the queue and cursor untouched for the next sync.
export async function applyPreservingPendingEdit(
  connection: RemoteSyncConnection,
  document: CanonicalSyncDocument,
  cursor: number,
  apply: (expectedProfile: ScoutProfileSyncPayload | undefined) => Promise<void>,
  submitted?: CanonicalDocumentQueueItem
) {
  const { datasetId, deviceId } = connection;
  const { documentType, documentId } = document;
  const queued = async () =>
    (await canonicalDocumentQueue.list({ datasetId, deviceId, documentType })).find(
      item => item.documentId === documentId
    );
  const item = submitted ?? (await queued());
  // Replaying an already applied deletion (e.g. after a cursor reset)
  // must not consume the rescout that was made in response to it.
  if (
    !submitted &&
    item &&
    item.documentType !== 'scout-profile' &&
    document.tombstone &&
    item.rescoutAfterRevision === document.revision
  )
    return false;
  const profile =
    documentType === 'scout-profile'
      ? await getScoutProfileSyncPort().loadProfile(documentId)
      : undefined;
  const assertUnchanged = async () => {
    if (!sameQueuedWrite(item, await queued()))
      throw new Error('Local work changed before replacement. Retry sync.');
  };
  if (item) {
    const token = JSON.stringify([item.id, item.writeToken, item.queuedAt]);
    const local = item.documentType === 'scout-profile' ? profile : item.document.payload;
    const restored = document.tombstone ? null : document.payload;
    const unchanged =
      stableJsonStringify(local) === stableJsonStringify(restored) ||
      (await isAppliedCopy(connection, document, local));
    await assertUnchanged();
    // Read, deduplicate and save without waiting, so another change can't slip in between.
    const edits = loadPreservedEdits(datasetId, deviceId);
    const previousToken = JSON.stringify([item.id, item.writeToken, item.queuedAt, cursor]);
    const preserved = edits.some(edit => edit.token === token || edit.token === previousToken);
    if (!preserved && !unchanged) {
      if (local === undefined)
        throw new Error('Cannot save the pending profile before restoring. Retry sync.');
      edits.push({
        token,
        documentType,
        documentId,
        cursor,
        local,
        restored,
        submissionId: item.writeToken ?? crypto.randomUUID(),
        scopeKey: item.documentType === 'scout-profile' ? undefined : item.document.scopeKey,
      });
      window.localStorage.setItem(storageKey(datasetId, deviceId), JSON.stringify(edits));
      window.dispatchEvent(new Event(preservedEditsChanged));
    }
  }
  await assertUnchanged();
  await apply(profile);
  await rememberAppliedDocument(connection, document);
  if (item) await canonicalDocumentQueue.acknowledgeUnchanged([item]);
  if (!(await queued())) {
    markRemoteSyncDocumentsSynced(datasetId, [
      documentType === 'scout-profile' ? `scout-profile:${documentId}` : documentId,
    ]);
  }
  return true;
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
