import { archiveScoutingEntryReplica, db } from '@/core/db/database';
import { isDemoRecord, isDemoScout } from '../lib/demoEvent';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { createCanonicalDocumentKey, normalizeScoutProfileName } from './canonicalDocumentIdentity';
import { createScoutRemoteSyncClientForConnection } from './remoteSyncClientFactory';
import { loadRemoteSyncConnection, type RemoteSyncConnection } from './remoteSyncConnection';
import {
  canonicalDocumentQueue,
  createValidPitReport,
  type CanonicalDocumentQueueItem,
} from './canonicalDocumentQueue';
import { createScoutingEntrySyncDocumentCandidate } from './scoutingEntryDocuments';
import { createScoutProfileSyncDocumentCandidate } from './scoutProfileDocuments';
import { getPitReportSyncPort } from './pitReportSyncPort';
import { getScoutProfileSyncPort } from './scoutProfileSyncPort';
import { resetSyncCursor } from './remoteSyncCursor';
import { serializeRecoveryRetryDocuments } from './rejoinRecoveryModel';
import type {
  RejoinRecoveryBatch,
  RejoinRecoveryDocumentCandidate,
  RejoinRecoveryEntry,
  JoinedDatasetClient,
} from './types';

const REJOIN_RECOVERY_CONTEXT_KEY = 'maneuver.remoteSync.rejoinRecoveryContext';
const REJOIN_RECOVERY_SUBMISSIONS_KEY = 'maneuver.remoteSync.rejoinRecoverySubmissions';
const REJOIN_RECOVERY_PENDING_SUBMISSION_KEY = 'maneuver.remoteSync.rejoinRecoveryPendingSubmission';
const RECOVERY_DOCUMENTS_PER_SUBMISSION = 5;

interface PendingRecoverySubmission {
  deviceId: string;
  prepared: PreparedPostRejoinRecoveryBatch;
  chunks: {
    submissionId: string;
    documents: RejoinRecoveryDocumentCandidate[];
    batch?: RejoinRecoveryBatch;
  }[];
}

export interface RevokedDeviceRecoveryContext {
  datasetId: string;
  revokedDeviceId: string;
  detectedAt: number;
  queuedDocuments: RejoinRecoveryDocumentCandidate[];
  queuedScoutNames: string[];
  localDataCapturedAt?: number;
  replicaResetAt?: number;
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

/** Copy a disconnected device's unsent work for review. Returns the queue items it copied. */
export async function captureRejoinRecoveryContext(
  connection: RemoteSyncConnection
): Promise<CanonicalDocumentQueueItem[]> {
  if (typeof window === 'undefined') return [];

  const queued = await canonicalDocumentQueue.list({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
  });
  // No waiting from here on, so that two captures can't overwrite each other.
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
  const queuedScoutNames = new Set(sameRevocation ? existing.queuedScoutNames : []);
  for (const item of queued) {
    if (item.documentType === 'scout-profile') queuedScoutNames.add(item.scoutName);
    else queuedDocuments.set(createCanonicalDocumentKey(item.documentType, item.documentId), item.document);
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
  return queued;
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
  if (connection) await preservePostRejoinRecoveryData(connection);
  const context = loadRejoinRecoveryContext();
  if (!connection || !context || connection.datasetId !== context.datasetId) {
    throw new Error('Rejoin the formerly connected Team dataset before preparing local recovery.');
  }
  if (connection.deviceId === context.revokedDeviceId) {
    throw new Error('Rejoin recovery requires a new joined device identity.');
  }

  return {
    datasetId: context.datasetId,
    revokedDeviceId: context.revokedDeviceId,
    documents: context.queuedDocuments,
  };
}

// Copy the work done while disconnected before the next sync can overwrite it.
// Later syncs and edits don't change the copies.
let recoveryPreservation = Promise.resolve();

export function preservePostRejoinRecoveryData(connection: RemoteSyncConnection): Promise<void> {
  const operation = recoveryPreservation.catch(() => undefined).then(() =>
    preserveAndIsolatePostRejoinRecoveryData(connection)
  );
  recoveryPreservation = operation;
  return operation;
}

async function preserveAndIsolatePostRejoinRecoveryData(connection: RemoteSyncConnection): Promise<void> {
  const context = loadRejoinRecoveryContext();
  if (!context || context.datasetId !== connection.datasetId ||
      context.revokedDeviceId === connection.deviceId || context.replicaResetAt !== undefined) return;

  if (context.localDataCapturedAt !== undefined) {
    await isolateRecoveryDocuments(context, connection);
    return;
  }

  const documents = new Map<string, RejoinRecoveryDocumentCandidate>();
  for (const document of context.queuedDocuments) {
    documents.set(createCanonicalDocumentKey(document.documentType, document.documentId), document);
  }

  const localEntries = (await db.scoutingData.toArray()) as ScoutingEntryBase<
    Record<string, unknown>
  >[];
  for (const entry of localEntries) {
    if (isDemoRecord(entry)) continue;
    if (Math.max(entry.timestamp, entry.lastCorrectedAt ?? 0) < context.detectedAt) continue;
    const document = createScoutingEntrySyncDocumentCandidate(entry);
    documents.set(createCanonicalDocumentKey(document.documentType, document.documentId), document);
  }

  for (const report of (await getPitReportSyncPort()?.loadAll()) ?? []) {
    if (isDemoRecord(report)) continue;
    if (report.timestamp < context.detectedAt) continue;
    const document = createValidPitReport(report);
    if (!document) continue;
    documents.set(createCanonicalDocumentKey(document.documentType, document.documentId), document);
  }

  const queuedScoutNames = new Set(
    context.queuedScoutNames.map(normalizeScoutProfileName)
  );
  for (const payload of await getScoutProfileSyncPort().loadAllProfiles()) {
    if (isDemoScout(payload.scout.name)) continue;
    const wasQueued = queuedScoutNames.has(
      normalizeScoutProfileName(payload.scout.name)
    );
    if (!wasQueued && payload.scout.lastUpdated < context.detectedAt) continue;
    const document = createScoutProfileSyncDocumentCandidate(payload);
    documents.set(createCanonicalDocumentKey(document.documentType, document.documentId), document);
  }

  const current = loadRejoinRecoveryContext();
  if (!current || current.datasetId !== context.datasetId ||
      current.revokedDeviceId !== context.revokedDeviceId || current.detectedAt !== context.detectedAt ||
      current.localDataCapturedAt !== undefined) return;
  const captured: RevokedDeviceRecoveryContext = {
    ...context,
    queuedDocuments: [...documents.values()],
    localDataCapturedAt: Date.now(),
  };
  window.localStorage.setItem(REJOIN_RECOVERY_CONTEXT_KEY, JSON.stringify(captured));
  await isolateRecoveryDocuments(captured, connection);
  window.dispatchEvent(new CustomEvent('remoteSyncRejoinRecoveryChanged'));
}

async function isolateRecoveryDocuments(
  context: RevokedDeviceRecoveryContext,
  connection: RemoteSyncConnection
): Promise<void> {
  // Save the review copy first, then remove the live record. Otherwise a later correction or
  // achievement would upload the whole record without review.
  const archiveCurrent = (documents: RejoinRecoveryDocumentCandidate[]): void => {
    const current = loadRejoinRecoveryContext();
    if (!current || current.datasetId !== context.datasetId ||
        current.revokedDeviceId !== context.revokedDeviceId || current.detectedAt !== context.detectedAt) {
      throw new Error('Recovery context changed before local data could be archived. Retry recovery.');
    }
    const saved = new Map(current.queuedDocuments.map(document => [
      createCanonicalDocumentKey(document.documentType, document.documentId), document,
    ]));
    for (const document of documents) {
      saved.set(createCanonicalDocumentKey(document.documentType, document.documentId), document);
    }
    // This callback runs inside the provider's read/delete transaction. A storage
    // failure aborts deletion; no async gap permits a new version to be discarded.
    window.localStorage.setItem(REJOIN_RECOVERY_CONTEXT_KEY, JSON.stringify({
      ...current, queuedDocuments: [...saved.values()],
    } satisfies RevokedDeviceRecoveryContext));
  };
  const queuedFor = async (
    documentType: CanonicalDocumentQueueItem['documentType'],
    documentIds: string[]
  ) => {
    const ids = new Set(documentIds);
    const queued = await canonicalDocumentQueue.list({ datasetId: context.datasetId, documentType });
    return queued.filter(item => ids.has(item.documentId));
  };
  const matchDocumentIds = context.queuedDocuments
    .filter(document => document.documentType === 'match-scouting-entry')
    .map(document => document.documentId);
  // The live matches and their queue items go in one step.
  await archiveScoutingEntryReplica(matchDocumentIds, async entries => {
    archiveCurrent(entries.map(createScoutingEntrySyncDocumentCandidate));
    await canonicalDocumentQueue.acknowledgeUnchanged(
      await queuedFor('match-scouting-entry', matchDocumentIds)
    );
  });
  const pitDocumentIds = context.queuedDocuments
    .filter(document => document.documentType === 'pit-scouting-entry')
    .map(document => document.documentId);
  if (pitDocumentIds.length) {
    await getPitReportSyncPort()?.remove(
      pitDocumentIds,
      reports => archiveCurrent(reports.flatMap(report => createValidPitReport(report) ?? [])),
      {
        holdPhotos: true,
        afterRemove: async () =>
          canonicalDocumentQueue.acknowledgeUnchanged(
            await queuedFor('pit-scouting-entry', pitDocumentIds)
          ),
      }
    );
  }
  for (const document of context.queuedDocuments) {
    if (document.documentType === 'scout-profile') {
      // A profile's queue item holds only the name. If the profile changes after this and is
      // still archived, there is nothing left to send. If it's made again, that is new work.
      const queued = await queuedFor('scout-profile', [document.documentId]);
      await getScoutProfileSyncPort().archiveProfile(document.documentId, payload => {
        archiveCurrent(payload ? [createScoutProfileSyncDocumentCandidate(payload)] : []);
      });
      await canonicalDocumentQueue.acknowledgeUnchanged(queued);
    }
  }
  // The next sync downloads the team's version of these records again, including ones that
  // haven't changed since this device's last sync. Work held for review stays separate.
  resetSyncCursor(connection.datasetId);
  const current = loadRejoinRecoveryContext();
  if (!current || current.datasetId !== context.datasetId ||
      current.revokedDeviceId !== context.revokedDeviceId ||
      current.detectedAt !== context.detectedAt) return;
  window.localStorage.setItem(REJOIN_RECOVERY_CONTEXT_KEY, JSON.stringify({
    ...current,
    replicaResetAt: Date.now(),
  } satisfies RevokedDeviceRecoveryContext));
}

let recoverySubmission = Promise.resolve<RejoinRecoveryBatch[]>([]);
const inFlightRecoverySubmissions = new Map<string, Promise<RejoinRecoveryBatch[]>>();

export function submitPostRejoinRecoveryBatch(
  adapterOverride?: JoinedDatasetClient,
  preparedOverride?: PreparedPostRejoinRecoveryBatch
): Promise<RejoinRecoveryBatch[]> {
  const connection = loadRemoteSyncConnection();
  const requestKey = JSON.stringify([connection?.datasetId, connection?.deviceId, preparedOverride]);
  const existing = inFlightRecoverySubmissions.get(requestKey);
  if (existing) return existing;
  const operation = recoverySubmission.catch(() => []).then(() =>
    submitRecoveryChunks(adapterOverride, preparedOverride)
  );
  inFlightRecoverySubmissions.set(requestKey, operation);
  const release = () => {
    if (inFlightRecoverySubmissions.get(requestKey) === operation) inFlightRecoverySubmissions.delete(requestKey);
  };
  void operation.then(release, release);
  recoverySubmission = operation;
  return operation;
}

async function submitRecoveryChunks(
  adapterOverride?: JoinedDatasetClient,
  preparedOverride?: PreparedPostRejoinRecoveryBatch
): Promise<RejoinRecoveryBatch[]> {
  const connection = loadRemoteSyncConnection();
  if (!connection) throw new Error('Rejoin a Team dataset before submitting local recovery.');
  await preservePostRejoinRecoveryData(connection);
  const prepared = preparedOverride ?? (await preparePostRejoinRecoveryBatch());
  if (prepared.datasetId !== connection.datasetId) {
    throw new Error('Prepared Rejoin recovery does not match the joined Team dataset.');
  }
  if (prepared.documents.length === 0) throw new Error('No local recovery entries are available.');
  const storageKey = `${REJOIN_RECOVERY_PENDING_SUBMISSION_KEY}.${connection.datasetId}.${connection.deviceId}`;
  const stored = window.localStorage.getItem(storageKey);
  let pending: PendingRecoverySubmission;
  if (stored) {
    pending = decodePendingRecoverySubmission(stored);
    if (pending.deviceId !== connection.deviceId ||
        JSON.stringify(pending.prepared) !== JSON.stringify(prepared)) {
      throw new Error('Retry the unfinished local recovery submission before submitting different entries.');
    }
  } else {
    pending = { deviceId: connection.deviceId, prepared: structuredClone(prepared), chunks: [] };
    for (let offset = 0; offset < prepared.documents.length; offset += RECOVERY_DOCUMENTS_PER_SUBMISSION) {
      pending.chunks.push({
        submissionId: crypto.randomUUID(),
        documents: structuredClone(prepared.documents.slice(offset, offset + RECOVERY_DOCUMENTS_PER_SUBMISSION)),
      });
    }
    window.localStorage.setItem(storageKey, JSON.stringify(pending));
  }
  const adapter = adapterOverride ?? createScoutRemoteSyncClientForConnection(connection);
  try {
    for (const chunk of pending.chunks) {
      if (!chunk.batch) {
        chunk.batch = await adapter.submitRejoinRecoveryBatch({
          datasetId: connection.datasetId,
          deviceId: connection.deviceId,
          revokedDeviceId: prepared.revokedDeviceId,
          submissionId: chunk.submissionId,
          documents: chunk.documents,
        });
        window.localStorage.setItem(storageKey, JSON.stringify(pending));
      }
      saveLocalRejoinRecoverySubmission({ batch: chunk.batch, lastCheckedAt: Date.now() });
    }
  } catch (error) {
    const submitted = pending.chunks.reduce((count, chunk) => count + (chunk.batch?.entries.length ?? 0), 0);
    throw new Error(`${submitted} of ${prepared.documents.length} recovery entries acknowledged. Retry to resume safely. ${error instanceof Error ? error.message : 'Submission failed.'}`);
  }
  const context = loadRejoinRecoveryContext();
  if (context?.datasetId === prepared.datasetId && context.revokedDeviceId === prepared.revokedDeviceId) {
    const submitted = new Set(prepared.documents.map(document => JSON.stringify(document)));
    const remaining = context.queuedDocuments.filter(document => !submitted.has(JSON.stringify(document)));
    if (remaining.length === 0) window.localStorage.removeItem(REJOIN_RECOVERY_CONTEXT_KEY);
    else window.localStorage.setItem(REJOIN_RECOVERY_CONTEXT_KEY, JSON.stringify({ ...context, queuedDocuments: remaining }));
  }
  window.localStorage.removeItem(storageKey);
  window.dispatchEvent(new CustomEvent('remoteSyncRejoinRecoveryChanged'));
  return pending.chunks.map(chunk => structuredClone(chunk.batch!));
}

function decodePendingRecoverySubmission(stored: string): PendingRecoverySubmission {
  try {
    const pending: unknown = JSON.parse(stored);
    if (typeof pending !== 'object' || pending === null) throw new Error();
    const value = pending as Partial<PendingRecoverySubmission>;
    if (typeof value.deviceId !== 'string' || !value.prepared ||
        typeof value.prepared.datasetId !== 'string' || typeof value.prepared.revokedDeviceId !== 'string' ||
        !Array.isArray(value.prepared.documents) || !Array.isArray(value.chunks) || value.chunks.length === 0) throw new Error();
    const submissionIds = new Set<string>();
    for (const chunk of value.chunks) {
      if (!chunk || typeof chunk.submissionId !== 'string' ||
          !/^[a-zA-Z0-9_-]{1,128}$/.test(chunk.submissionId) || submissionIds.has(chunk.submissionId) ||
          !Array.isArray(chunk.documents) || chunk.documents.length < 1 ||
          chunk.documents.length > RECOVERY_DOCUMENTS_PER_SUBMISSION) throw new Error();
      submissionIds.add(chunk.submissionId);
      if (chunk.batch !== undefined && (!isRejoinRecoveryBatch(chunk.batch) ||
          chunk.batch.batchId !== chunk.submissionId || chunk.batch.datasetId !== value.prepared.datasetId ||
          chunk.batch.submittedByDeviceId !== value.deviceId ||
          chunk.batch.revokedDeviceId !== value.prepared.revokedDeviceId ||
          serializeRecoveryRetryDocuments(chunk.batch.entries.map(entry => entry.document)) !== serializeRecoveryRetryDocuments(chunk.documents))) throw new Error();
    }
    if (JSON.stringify(value.chunks.flatMap(chunk => chunk.documents)) !== JSON.stringify(value.prepared.documents)) throw new Error();
    return value as PendingRecoverySubmission;
  } catch {
    throw new Error('Saved recovery submission progress is unreadable. The original recovery data has been preserved; repair or restore the saved progress before retrying.');
  }
}

export async function refreshPostRejoinRecoveryBatchStatus(
  adapterOverride?: JoinedDatasetClient
): Promise<RejoinRecoveryBatch[]> {
  const connection = loadRemoteSyncConnection();
  if (!connection) {
    throw new Error('Rejoin a Team dataset before refreshing local recovery status.');
  }
  const adapter = adapterOverride ?? createScoutRemoteSyncClientForConnection(connection);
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

function saveLocalRejoinRecoverySubmissions(submissions: LocalRejoinRecoverySubmission[]): void {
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

function isLocalRejoinRecoverySubmission(value: unknown): value is LocalRejoinRecoverySubmission {
  if (typeof value !== 'object' || value === null) return false;
  const submission = value as LocalRejoinRecoverySubmission;
  return typeof submission.lastCheckedAt === 'number' && isRejoinRecoveryBatch(submission.batch);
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
