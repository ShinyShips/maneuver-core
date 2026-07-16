import { db } from '@/core/db/database';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { createCanonicalDocumentKey } from './canonicalDocumentIdentity';
import { createRemoteSyncAdapterForConnection } from './remoteSyncAdapterFactory';
import { loadRemoteSyncConnection, type RemoteSyncConnection } from './remoteSyncConnection';
import {
  canonicalDocumentQueue,
  type MatchScoutingQueueItem,
  type ScoutProfileQueueItem,
} from './canonicalDocumentQueue';
import { createScoutingEntrySyncDocumentCandidate } from './scoutingEntryDocuments';
import { createScoutProfileSyncDocumentCandidate } from './scoutProfileDocuments';
import { getScoutProfileSyncPort } from './scoutProfileSyncPort';
import type {
  RejoinRecoveryBatch,
  RejoinRecoveryDocumentCandidate,
  RejoinRecoveryEntry,
  RemoteSyncClientAdapter,
} from './types';

const REJOIN_RECOVERY_CONTEXT_KEY = 'maneuver.remoteSync.rejoinRecoveryContext';
const REJOIN_RECOVERY_SUBMISSIONS_KEY = 'maneuver.remoteSync.rejoinRecoverySubmissions';

export interface RevokedDeviceRecoveryContext {
  datasetId: string;
  revokedDeviceId: string;
  detectedAt: number;
  queuedDocuments: RejoinRecoveryDocumentCandidate[];
  queuedScoutNames: string[];
}

export interface PreparedPostRejoinRecoveryBatch {
  datasetId: string;
  revokedDeviceId: string;
  documents: RejoinRecoveryDocumentCandidate[];
}

export interface LocalRejoinRecoverySubmission {
  batch: RejoinRecoveryBatch;
  lastCheckedAt: number;
}

export interface RejectedRejoinRecoveryEntry extends RejoinRecoveryEntry {
  batchId: string;
  revokedDeviceId: string;
  submittedAt: number;
}

export function captureRejoinRecoveryContext(connection: RemoteSyncConnection): void {
  if (typeof window === 'undefined') return;

  const existing = loadRejoinRecoveryContext();
  const sameRevocation =
    existing?.datasetId === connection.datasetId &&
    existing.revokedDeviceId === connection.deviceId;
  const queuedDocuments = new Map<string, RejoinRecoveryDocumentCandidate>();
  for (const document of sameRevocation ? existing.queuedDocuments : []) {
    queuedDocuments.set(
      createCanonicalDocumentKey(document.documentType, document.documentId),
      document
    );
  }
  for (const document of (canonicalDocumentQueue.list({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    documentType: 'match-scouting-entry',
  }) as MatchScoutingQueueItem[])
    .map(item => item.document)) {
    queuedDocuments.set(
      createCanonicalDocumentKey(document.documentType, document.documentId),
      document
    );
  }
  const queuedScoutNames = new Set(sameRevocation ? existing.queuedScoutNames : []);
  for (const scoutName of (canonicalDocumentQueue.list({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    documentType: 'scout-profile',
  }) as ScoutProfileQueueItem[])
    .map(item => item.scoutName)) {
    queuedScoutNames.add(scoutName);
  }
  const context: RevokedDeviceRecoveryContext = {
    datasetId: connection.datasetId,
    revokedDeviceId: connection.deviceId,
    detectedAt: sameRevocation ? existing.detectedAt : Date.now(),
    queuedDocuments: [...queuedDocuments.values()],
    queuedScoutNames: [...queuedScoutNames],
  };
  window.localStorage.setItem(REJOIN_RECOVERY_CONTEXT_KEY, JSON.stringify(context));
  window.dispatchEvent(new CustomEvent('remoteSyncRejoinRecoveryChanged'));
}

export function loadRejoinRecoveryContext(): RevokedDeviceRecoveryContext | null {
  if (typeof window === 'undefined') return null;
  const stored = window.localStorage.getItem(REJOIN_RECOVERY_CONTEXT_KEY);
  if (!stored) return null;
  try {
    const value: unknown = JSON.parse(stored);
    return isRevokedDeviceRecoveryContext(value) ? value : null;
  } catch {
    return null;
  }
}

export async function preparePostRejoinRecoveryBatch(): Promise<PreparedPostRejoinRecoveryBatch> {
  const connection = loadRemoteSyncConnection();
  const context = loadRejoinRecoveryContext();
  if (!connection || !context || connection.datasetId !== context.datasetId) {
    throw new Error('Rejoin the formerly connected Team dataset before preparing local recovery.');
  }
  if (connection.deviceId === context.revokedDeviceId) {
    throw new Error('Rejoin recovery requires a new joined device identity.');
  }

  const documents = new Map<string, RejoinRecoveryDocumentCandidate>();
  for (const document of context.queuedDocuments) {
    documents.set(createCanonicalDocumentKey(document.documentType, document.documentId), document);
  }

  const localEntries = (await db.scoutingData.toArray()) as ScoutingEntryBase<
    Record<string, unknown>
  >[];
  for (const entry of localEntries) {
    if (Math.max(entry.timestamp, entry.lastCorrectedAt ?? 0) < context.detectedAt) continue;
    const document = createScoutingEntrySyncDocumentCandidate(entry);
    documents.set(createCanonicalDocumentKey(document.documentType, document.documentId), document);
  }

  const queuedScoutNames = new Set(
    context.queuedScoutNames.map(name => name.normalize('NFKC').trim().toLowerCase())
  );
  for (const payload of await getScoutProfileSyncPort().loadAllProfiles()) {
    const wasQueued = queuedScoutNames.has(
      payload.scout.name.normalize('NFKC').trim().toLowerCase()
    );
    if (!wasQueued && payload.scout.lastUpdated < context.detectedAt) continue;
    const document = createScoutProfileSyncDocumentCandidate(payload);
    documents.set(createCanonicalDocumentKey(document.documentType, document.documentId), document);
  }

  return {
    datasetId: context.datasetId,
    revokedDeviceId: context.revokedDeviceId,
    documents: [...documents.values()],
  };
}

export async function submitPostRejoinRecoveryBatch(
  adapterOverride?: RemoteSyncClientAdapter,
  preparedOverride?: PreparedPostRejoinRecoveryBatch
): Promise<RejoinRecoveryBatch> {
  const connection = loadRemoteSyncConnection();
  if (!connection) throw new Error('Rejoin a Team dataset before submitting local recovery.');
  const prepared = preparedOverride ?? (await preparePostRejoinRecoveryBatch());
  if (prepared.datasetId !== connection.datasetId) {
    throw new Error('Prepared Rejoin recovery does not match the joined Team dataset.');
  }
  const adapter = adapterOverride ?? createRemoteSyncAdapterForConnection(connection);
  const batch = await adapter.submitRejoinRecoveryBatch({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    revokedDeviceId: prepared.revokedDeviceId,
    documents: prepared.documents,
  });
  saveLocalRejoinRecoverySubmission({ batch, lastCheckedAt: Date.now() });
  window.localStorage.removeItem(REJOIN_RECOVERY_CONTEXT_KEY);
  window.dispatchEvent(new CustomEvent('remoteSyncRejoinRecoveryChanged'));
  return batch;
}

export async function refreshPostRejoinRecoveryBatchStatus(
  adapterOverride?: RemoteSyncClientAdapter
): Promise<RejoinRecoveryBatch[]> {
  const connection = loadRemoteSyncConnection();
  if (!connection) {
    throw new Error('Rejoin a Team dataset before refreshing local recovery status.');
  }
  const adapter = adapterOverride ?? createRemoteSyncAdapterForConnection(connection);
  const submissions = loadLocalRejoinRecoverySubmissions();
  const refreshed: LocalRejoinRecoverySubmission[] = [];

  for (const submission of submissions) {
    if (
      submission.batch.datasetId !== connection.datasetId ||
      submission.batch.submittedByDeviceId !== connection.deviceId
    ) {
      refreshed.push(submission);
      continue;
    }
    const batch = await adapter.getSubmittedRejoinRecoveryBatch({
      datasetId: submission.batch.datasetId,
      deviceId: connection.deviceId,
      batchId: submission.batch.batchId,
    });
    if (batch.status !== 'completed' || batch.entries.some(entry => entry.status === 'held')) {
      refreshed.push({ batch, lastCheckedAt: Date.now() });
    }
  }

  saveLocalRejoinRecoverySubmissions(refreshed);
  return refreshed
    .filter(
      submission =>
        submission.batch.datasetId === connection.datasetId &&
        submission.batch.submittedByDeviceId === connection.deviceId
    )
    .map(submission => structuredClone(submission.batch));
}

export function loadRejectedRejoinRecoveryEntries(): RejectedRejoinRecoveryEntry[] {
  const connection = loadRemoteSyncConnection();
  if (!connection) return [];
  return loadLocalRejoinRecoverySubmissions()
    .filter(
      submission =>
        submission.batch.datasetId === connection.datasetId &&
        submission.batch.submittedByDeviceId === connection.deviceId
    )
    .flatMap(submission =>
      submission.batch.entries
        .filter(entry => entry.status === 'held')
        .map(entry => ({
          ...structuredClone(entry),
          batchId: submission.batch.batchId,
          revokedDeviceId: submission.batch.revokedDeviceId,
          submittedAt: submission.batch.submittedAt,
        }))
    );
}

export function prepareRejectedRejoinRecoveryEntries(
  batchId?: string,
  entryIds?: string[]
): PreparedPostRejoinRecoveryBatch {
  const connection = loadRemoteSyncConnection();
  if (!connection) {
    throw new Error('Rejoin a Team dataset before preparing held recovery entries.');
  }
  const candidateSubmissions = loadLocalRejoinRecoverySubmissions().filter(
    submission =>
      submission.batch.datasetId === connection.datasetId &&
      submission.batch.submittedByDeviceId === connection.deviceId &&
      submission.batch.entries.some(entry => entry.status === 'held') &&
      (batchId === undefined || submission.batch.batchId === batchId)
  );
  if (candidateSubmissions.length === 0) {
    throw new Error('No rejected Rejoin recovery entries are available for preparation.');
  }
  if (candidateSubmissions.length > 1) {
    throw new Error('Select one Rejoin recovery batch before preparing rejected entries.');
  }
  const submission = candidateSubmissions[0]!;
  const selectedEntryIds = entryIds === undefined ? undefined : new Set(entryIds);
  const documents = submission.batch.entries
    .filter(
      entry =>
        entry.status === 'held' &&
        (selectedEntryIds === undefined || selectedEntryIds.has(entry.entryId))
    )
    .map(entry => structuredClone(entry.document));
  if (documents.length === 0) {
    throw new Error('No selected rejected Rejoin recovery entries are available.');
  }
  return {
    datasetId: submission.batch.datasetId,
    revokedDeviceId: submission.batch.revokedDeviceId,
    documents,
  };
}

function saveLocalRejoinRecoverySubmission(submission: LocalRejoinRecoverySubmission): void {
  const submissions = loadLocalRejoinRecoverySubmissions().filter(
    candidate => candidate.batch.batchId !== submission.batch.batchId
  );
  submissions.push(structuredClone(submission));
  saveLocalRejoinRecoverySubmissions(submissions);
}

function loadLocalRejoinRecoverySubmissions(): LocalRejoinRecoverySubmission[] {
  if (typeof window === 'undefined') return [];
  const stored = window.localStorage.getItem(REJOIN_RECOVERY_SUBMISSIONS_KEY);
  if (!stored) return [];
  try {
    const value: unknown = JSON.parse(stored);
    return Array.isArray(value) && value.every(isLocalRejoinRecoverySubmission)
      ? structuredClone(value)
      : [];
  } catch {
    return [];
  }
}

function saveLocalRejoinRecoverySubmissions(
  submissions: LocalRejoinRecoverySubmission[]
): void {
  if (typeof window === 'undefined') return;
  if (submissions.length === 0) {
    window.localStorage.removeItem(REJOIN_RECOVERY_SUBMISSIONS_KEY);
  } else {
    window.localStorage.setItem(REJOIN_RECOVERY_SUBMISSIONS_KEY, JSON.stringify(submissions));
  }
  window.dispatchEvent(new CustomEvent('remoteSyncRejoinRecoveryChanged'));
}

function isRevokedDeviceRecoveryContext(value: unknown): value is RevokedDeviceRecoveryContext {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as RevokedDeviceRecoveryContext).datasetId === 'string' &&
    typeof (value as RevokedDeviceRecoveryContext).revokedDeviceId === 'string' &&
    typeof (value as RevokedDeviceRecoveryContext).detectedAt === 'number' &&
    Array.isArray((value as RevokedDeviceRecoveryContext).queuedDocuments) &&
    Array.isArray((value as RevokedDeviceRecoveryContext).queuedScoutNames)
  );
}

function isLocalRejoinRecoverySubmission(
  value: unknown
): value is LocalRejoinRecoverySubmission {
  if (typeof value !== 'object' || value === null) return false;
  const submission = value as LocalRejoinRecoverySubmission;
  return (
    typeof submission.lastCheckedAt === 'number' &&
    isRejoinRecoveryBatch(submission.batch)
  );
}

function isRejoinRecoveryBatch(value: unknown): value is RejoinRecoveryBatch {
  if (typeof value !== 'object' || value === null) return false;
  const batch = value as RejoinRecoveryBatch;
  return (
    typeof batch.batchId === 'string' &&
    typeof batch.datasetId === 'string' &&
    typeof batch.revokedDeviceId === 'string' &&
    typeof batch.submittedByDeviceId === 'string' &&
    typeof batch.submittedAt === 'number' &&
    ['pending', 'partially-reviewed', 'completed'].includes(batch.status) &&
    Array.isArray(batch.entries) &&
    batch.entries.every(isRejoinRecoveryEntry)
  );
}

function isRejoinRecoveryEntry(value: unknown): value is RejoinRecoveryEntry {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as RejoinRecoveryEntry;
  return (
    typeof entry.entryId === 'string' &&
    ['pending', 'imported', 'held'].includes(entry.status) &&
    typeof entry.document === 'object' &&
    entry.document !== null &&
    typeof entry.document.documentId === 'string' &&
    typeof entry.document.documentType === 'string'
  );
}
