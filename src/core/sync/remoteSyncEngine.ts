import { applyPreservingPendingEdit, submitPreservedEdits } from './browserRestoreEdits';
import { MATCH_UPLOAD_BATCH_SIZE } from './matchUpload';
import type {
  CanonicalSyncChange,
  CanonicalSyncDocument,
  JoinedDatasetClient,
  JoinedDatasetOverview,
  PushDocumentsResult,
} from './types';
import { applyRemoteScoutingEntryChanges, applyRemoteScoutingEntryIfNewer } from '@/core/db/database';
import type { PitScoutingEntryBase } from '@/core/types/pit-scouting';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { loadRemoteSyncConnection, type RemoteSyncConnection } from './remoteSyncConnection';
import {
  canonicalDocumentQueue,
  sameQueuedWrite,
  type CanonicalDocumentQueueItem,
  type MatchScoutingQueueItem,
  type PitReportQueueItem,
  type ScoutProfileQueueItem,
} from './canonicalDocumentQueue';
import type { ScoutingEntrySyncDocument } from './scoutingEntryDocuments';
import {
  createPitReportDocumentCandidate,
  mergePitReportPayloads,
  pitReportPayloadsEqual,
  toLocalPitReport,
  type PitReportPayload,
} from './pitReportDocuments';
import { getPitReportSyncPort, type PitReportSyncPort } from './pitReportSyncPort';
import { loadSyncCursor, loadSyncCursorEpoch, saveSyncCursor } from './remoteSyncCursor';
import {
  isAppliedCopy,
  loadSeenRevision,
  markRemoteSyncDocumentsSynced,
  rememberAppliedDocument,
} from './remoteSyncDocumentStatus';
import { createScoutRemoteSyncClientForConnection } from './remoteSyncClientFactory';
import {
  BrokenTeamRecordsError,
  RemoteSyncDeviceRevokedError,
  ScoutProfileClaimConflictError,
} from './remoteSyncErrors';
import { collectReceivedChanges, recordSentChanges } from './recentSyncChanges';
import { summarizeTeamRecord } from './teamRecordDescription';
import { disconnectRemoteSyncDeviceIfRevoked } from './remoteSyncRevocation';
import { preservePostRejoinRecoveryData } from './rejoinRecoveryPreparation';
import { assertCanonicalDocumentPayload } from './canonicalDocumentValidation';
import { createCanonicalDocumentKey } from './canonicalDocumentIdentity';
import { eventSyncScopeIncludes } from './eventSyncScopeModel';
import {
  createScoutProfileSyncDocumentCandidate,
  scoutProfilePayloadsEqual,
  reconcileScoutProfile,
  type ScoutProfileSyncDocument,
  type ScoutProfileSyncPayload,
} from './scoutProfileDocuments';
import { getScoutProfileSyncPort } from './scoutProfileSyncPort';
import { loadSkippedScoutProfiles, saveSkippedScoutProfiles } from './skippedScoutProfiles';
import {
  isScoutProfileIdentityBound,
  markScoutProfileIdentityBound,
  recordScoutNameCollision,
  ScoutNameCollisionError,
} from './scoutNameCollision';

export interface RemoteSyncRunResult {
  pushedCount: number;
  pulledCount: number;
  cursor: number;
}

export async function readJoinedDatasetOverview(
  adapterOverride?: JoinedDatasetClient
): Promise<JoinedDatasetOverview> {
  const connection = loadRemoteSyncConnection();

  if (!connection) {
    throw new Error('Join a Team dataset before reading dataset health.');
  }

  const adapter = adapterOverride ?? createScoutRemoteSyncClientForConnection(connection);
  try {
    return await adapter.getJoinedDatasetOverview({
      datasetId: connection.datasetId,
      deviceId: connection.deviceId,
    });
  } catch (error) {
    await disconnectRemoteSyncDeviceIfRevoked(error, connection);
    throw error;
  }
}

export async function syncScoutingEntries(
  adapterOverride?: JoinedDatasetClient
): Promise<RemoteSyncRunResult> {
  const connection = loadRemoteSyncConnection();

  if (!connection) {
    throw new Error('Join a Team dataset before syncing scouting entries.');
  }

  const adapter = adapterOverride ?? createScoutRemoteSyncClientForConnection(connection);

  try {
    await preservePostRejoinRecoveryData(connection);
    const cursorEpoch = loadSyncCursorEpoch(connection.datasetId);
    const assertCurrentScope = () => {
      const current = loadRemoteSyncConnection();
      if (
        current?.datasetId !== connection.datasetId ||
        current.deviceId !== connection.deviceId ||
        JSON.stringify(current.eventSyncScope) !== JSON.stringify(connection.eventSyncScope) ||
        loadSyncCursorEpoch(connection.datasetId) !== cursorEpoch
      ) {
        throw new Error('Remote sync scope or connection changed. Retry syncing with the current scope.');
      }
    };
    const initialPullResult = await pullRemoteChanges(connection, adapter, assertCurrentScope);
    assertCurrentScope();
    const entries = await pushQueuedScoutingEntries(
      connection, adapter, initialPullResult.cursor, assertCurrentScope
    );
    assertCurrentScope();
    const pushedScoutProfileCount = await pushQueuedScoutProfiles(
      connection, adapter, assertCurrentScope
    );
    assertCurrentScope();
    const pushedPitReportCount = await pushQueuedPitReports(
      connection, adapter, assertCurrentScope
    );
    assertCurrentScope();
    const pushedCount = entries.count + pushedScoutProfileCount + pushedPitReportCount;
    // Skip the second download if our upload was the only change since the first one.
    // Otherwise, download again to pick up everything else.
    const acknowledgedCursor =
      !initialPullResult.needsFollowUp &&
      pushedScoutProfileCount === 0 &&
      pushedPitReportCount === 0 &&
      entries.nextCursor !== undefined &&
      loadSyncCursor(connection.datasetId) === initialPullResult.cursor
        ? entries.nextCursor
        : undefined;
    if (acknowledgedCursor !== undefined) saveSyncCursor(connection.datasetId, acknowledgedCursor);
    const finalPullResult =
      (pushedCount > 0 && acknowledgedCursor === undefined) || initialPullResult.needsFollowUp
        ? await pullRemoteChanges(connection, adapter, assertCurrentScope)
        : undefined;
    const queueHealth = await canonicalDocumentQueue.getHealth();
    await canonicalDocumentQueue.setHealth({
      state: queueHealth.pendingWrites > 0 ? 'healthy' : 'idle',
      pendingWrites: queueHealth.pendingWrites,
      lastSuccessfulSyncAt: Date.now(),
    });

    return {
      pushedCount,
      pulledCount: initialPullResult.pulledCount + (finalPullResult?.pulledCount ?? 0),
      cursor: finalPullResult?.cursor ?? acknowledgedCursor ?? initialPullResult.cursor,
    };
  } catch (error) {
    await disconnectRemoteSyncDeviceIfRevoked(error, connection);
    try {
      await canonicalDocumentQueue.setHealth({
        ...(await canonicalDocumentQueue.getHealth()),
        state:
          error instanceof RemoteSyncDeviceRevokedError || error instanceof ScoutNameCollisionError
            ? 'blocked'
            : typeof navigator !== 'undefined' && navigator.onLine
              ? 'error'
              : 'offline',
        blockedReason: error instanceof Error ? error.message : 'Remote sync failed.',
      });
    } catch (healthError) {
      // Report why the sync failed, not this.
      console.warn('Could not save the sync status:', healthError);
    }
    throw error;
  }
}

async function pushQueuedScoutingEntries(
  connection: RemoteSyncConnection,
  adapter: JoinedDatasetClient,
  afterCursor: number,
  assertCurrentScope: () => void
): Promise<{ count: number; nextCursor?: number }> {
  const list = () => canonicalDocumentQueue.list({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    documentType: 'match-scouting-entry',
  }) as Promise<MatchScoutingQueueItem[]>;

  const snapshot = await list();
  let count = 0;
  for (let offset = 0; offset < snapshot.length; offset += MATCH_UPLOAD_BATCH_SIZE) {
    assertCurrentScope();
    const batch = snapshot.slice(offset, offset + MATCH_UPLOAD_BATCH_SIZE);
    if (offset > 0) {
      const current = new Map((await list()).map(item => [item.id, item]));
      // Leave replacements for the next sync instead of sending stale edits.
      if (batch.some(item => !sameQueuedWrite(current.get(item.id), item))) break;
    }
    const result = await pushMatchBatch(connection, adapter, batch, afterCursor, assertCurrentScope);
    if (snapshot.length === 1) return result;
    count += result.count;
  }
  return { count };
}

async function pushMatchBatch(
  connection: RemoteSyncConnection,
  adapter: JoinedDatasetClient,
  queueItems: MatchScoutingQueueItem[],
  afterCursor: number,
  assertCurrentScope: () => void
): Promise<{ count: number; nextCursor?: number }> {
  await canonicalDocumentQueue.markAttempted(queueItems.map(item => item.id));
  const result = await adapter.pushDocuments<ScoutingEntryBase<Record<string, unknown>>>({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    documents: queueItems.map(({ document, rescoutAfterRevision }) =>
      rescoutAfterRevision === undefined ? document : { ...document, rescoutAfterRevision }
    ),
  });
  assertCurrentScope();
  await settleUploads(connection, queueItems, result, async document => {
    await applyRemoteScoutingEntryIfNewer(document.payload);
    return true;
  });

  const [own] = result.committed;
  if (
    queueItems.length === 1 &&
    result.committed.length === 1 &&
    own?.documentType === 'match-scouting-entry' &&
    !own.tombstone &&
    own.datasetId === connection.datasetId &&
    own.updatedByDeviceId === connection.deviceId &&
    own.documentId === queueItems[0]!.documentId &&
    result.appendedAfterCursor === afterCursor &&
    Number.isSafeInteger(result.cursor) &&
    result.cursor === afterCursor + 1
  ) {
    return { count: 1, nextCursor: result.cursor };
  }
  return { count: queueItems.length };
}

async function pushQueuedPitReports(
  connection: RemoteSyncConnection,
  adapter: JoinedDatasetClient,
  assertCurrentScope: () => void
): Promise<number> {
  const port = getPitReportSyncPort();
  if (!port) return 0;
  const { datasetId, deviceId } = connection;
  const queued = () =>
    canonicalDocumentQueue.list({
      datasetId, deviceId, documentType: 'pit-scouting-entry',
    }) as Promise<PitReportQueueItem[]>;

  let count = 0;
  for (const item of await queued()) {
    assertCurrentScope();
    // Leave a newer edit for the next sync instead of sending this one.
    if (!sameQueuedWrite((await queued()).find(row => row.id === item.id), item)) continue;
    await canonicalDocumentQueue.markAttempted([item.id]);
    const { document, rescoutAfterRevision, basedOnRevision } = item;
    const result = await adapter.pushDocuments<PitReportPayload>({
      datasetId,
      deviceId,
      documents: [{ ...document, rescoutAfterRevision, basedOnRevision }],
    });
    assertCurrentScope();
    await settleUploads(connection, [item], result, async committed => {
      let wasUnchanged = false;
      await port.update(committed.documentId, current => {
        if (!current) return undefined;
        const local = createPitReportDocumentCandidate(current).payload;
        wasUnchanged = pitReportPayloadsEqual(local, document.payload);
        return toLocalPitReport(
          current,
          wasUnchanged ? committed.payload : mergePitReportPayloads(committed.payload, local)
        );
      });
      return wasUnchanged;
    });
    count += 1;
  }
  return count;
}

async function pushQueuedScoutProfiles(
  connection: RemoteSyncConnection,
  adapter: JoinedDatasetClient,
  assertCurrentScope: () => void
): Promise<number> {
  const list = () =>
    canonicalDocumentQueue.list({
      datasetId: connection.datasetId,
      deviceId: connection.deviceId,
      documentType: 'scout-profile',
    }) as Promise<ScoutProfileQueueItem[]>;

  // Profiles share the match limit: one transaction can only check a few documents.
  const snapshot = await list();
  let count = 0;
  for (let offset = 0; offset < snapshot.length; offset += MATCH_UPLOAD_BATCH_SIZE) {
    assertCurrentScope();
    const batch = snapshot.slice(offset, offset + MATCH_UPLOAD_BATCH_SIZE);
    if (offset > 0) {
      const current = new Map((await list()).map(item => [item.id, item]));
      if (batch.some(item => !sameQueuedWrite(current.get(item.id), item))) break;
    }
    count += await pushScoutProfileBatch(connection, adapter, batch);
  }
  return count;
}

async function pushScoutProfileBatch(
  connection: RemoteSyncConnection,
  adapter: JoinedDatasetClient,
  queueItems: ScoutProfileQueueItem[]
): Promise<number> {
  const scoutProfiles = getScoutProfileSyncPort();
  const queuedProfiles = (
    await Promise.all(
      queueItems.map(async item => ({
        item,
        payload: await scoutProfiles.loadProfile(item.scoutName),
      }))
    )
  ).filter(
    (queued): queued is { item: (typeof queueItems)[number]; payload: ScoutProfileSyncPayload } =>
      queued.payload !== undefined
  );

  const queuedProfileIds = new Set(queuedProfiles.map(({ item }) => item.id));
  await canonicalDocumentQueue.acknowledgeUnchanged(
    queueItems.filter(item => !queuedProfileIds.has(item.id))
  );

  if (queuedProfiles.length === 0) {
    return 0;
  }

  await canonicalDocumentQueue.markAttempted(queuedProfiles.map(({ item }) => item.id));
  const result = await adapter
    .pushDocuments<ScoutProfileSyncPayload>({
      datasetId: connection.datasetId,
      deviceId: connection.deviceId,
      unboundScoutProfileIds: queuedProfiles
        .filter(({ item }) => !isScoutProfileIdentityBound(connection.datasetId, item.documentId))
        .map(({ item }) => item.documentId),
      documents: queuedProfiles.map(({ payload }) =>
        createScoutProfileSyncDocumentCandidate(payload)
      ),
    })
    .catch(error => {
      if (error instanceof ScoutProfileClaimConflictError) {
        const submitted = queuedProfiles.find(({ item }) => item.documentId === error.documentId);
        if (submitted) {
          throw new ScoutNameCollisionError(
            recordScoutNameCollision({
              datasetId: connection.datasetId,
              documentId: error.documentId,
              localName: submitted.payload.scout.name,
              remoteName: error.remoteName,
            })
          );
        }
      }
      throw error;
    });

  await settleUploads(
    connection,
    queuedProfiles.map(({ item }) => item),
    result,
    async document => {
      const submitted = queuedProfiles.find(({ item }) => item.documentId === document.documentId)!;
      const applied = await scoutProfiles.applyRemoteProfileIfUnchanged(
        document.payload,
        submitted.payload
      );
      markScoutProfileIdentityBound(connection.datasetId, document.documentId);
      return applied;
    }
  );
  return queuedProfiles.length;
}

// A transaction can publish some targets while leaving others deleted.
// Only acknowledge versions accounted for by the actual response.
async function settleUploads<TPayload>(
  connection: RemoteSyncConnection,
  submitted: CanonicalDocumentQueueItem[],
  result: PushDocumentsResult<TPayload>,
  apply: (document: CanonicalSyncDocument<TPayload>) => Promise<boolean>
) {
  const { datasetId, deviceId } = connection;
  const itemFor = (document: CanonicalSyncDocument) => {
    assertCanonicalDocumentPayload(document);
    const item = submitted.find(
      row => row.documentType === document.documentType && row.documentId === document.documentId
    );
    if (!item) throw new Error('Unexpected remote sync upload result.');
    return item;
  };
  for (const document of result.blockedByCleanup ?? []) {
    await applyReplacement(connection, document, result.cursor, itemFor(document));
  }
  const handled: CanonicalDocumentQueueItem[] = [];
  const applied: CanonicalDocumentQueueItem[] = [];
  const sent: CanonicalSyncDocument[] = [];
  for (const document of result.committed) {
    const item = itemFor(document);
    if (document.tombstone) {
      await applyReplacement(connection, document, result.cursor, item);
      continue;
    }
    if (await apply(document)) applied.push(item);
    await rememberAppliedDocument(connection, document);
    handled.push(item);
    sent.push(document);
  }
  if (!handled.length) return;
  await canonicalDocumentQueue.acknowledgeUnchanged(handled);
  recordSentChanges(connection, sent);
  const pending = new Set(
    (await canonicalDocumentQueue.list({ datasetId, deviceId })).map(item => item.id)
  );
  markRemoteSyncDocumentsSynced(
    datasetId,
    applied
      .filter(item => !pending.has(item.id))
      .map(item =>
        item.documentType === 'scout-profile' ? `scout-profile:${item.documentId}` : item.documentId
      )
  );
}

const CHANGE_PAGE_SIZE = 100;
// The whole history is validated before any of it is applied. Keep the downloaded pages, up to
// this limit, so they aren't read from Firestore twice. Download again if the limit is passed,
// a change is invalid or a different restore appears partway through.
const MAX_BUFFERED_PULL_BYTES = 64 * 1024 * 1024;

function createPullBuffer() {
  let rows: CanonicalSyncChange[] | undefined = [];
  let restoreId: string | undefined;
  let bytes = 0;
  const pages: Blob[] = [];

  async function* bufferedPages() {
    for (const page of pages) {
      const changes: CanonicalSyncChange[] = JSON.parse(await page.text());
      yield* changes;
    }
    yield* rows ?? [];
  }

  function discard() {
    pages.length = 0;
    rows = undefined;
  }

  function retain(change: CanonicalSyncChange) {
    if (!rows) return;
    const replacement = change.authoritativeReplacement;
    if (replacement) {
      if (replacement.kind !== 'restore' || !replacement.sourceId.startsWith('browser-')) {
        return discard();
      }
      // Restoring one deleted match only adds a change. A second full restore
      // replaces the history, so the pages collected so far may be out of date.
      if (
        !replacement.sourceId.startsWith('browser-repair-') &&
        (pages.length || rows.length) &&
        restoreId !== replacement.sourceId
      ) return discard();
      restoreId ??= replacement.sourceId;
    }
    if (change.document.tombstone && !restoreId) return discard();

    rows.push(change);
    if (rows.length === CHANGE_PAGE_SIZE) {
      try {
        const page = new Blob([JSON.stringify(rows)]);
        bytes += page.size;
        if (bytes > MAX_BUFFERED_PULL_BYTES) return discard();
        pages.push(page);
        rows = [];
      } catch {
        discard();
      }
    }
  }
  return {
    retain,
    discard,
    get rows() { return pages.length ? bufferedPages() : rows; },
    get needsFollowUp() { return !rows || pages.length > 0 || restoreId !== undefined; },
  };
}

async function pullRemoteChanges(
  connection: RemoteSyncConnection,
  adapter: JoinedDatasetClient,
  assertCurrentScope: () => void
): Promise<{ pulledCount: number; cursor: number; needsFollowUp: boolean }> {
  assertCurrentScope();
  const initialCursor = loadSyncCursor(connection.datasetId);
  let validatedCursor = initialCursor;
  let scannedThrough = initialCursor;
  const invalidDocuments = new Map<string, { record: string; error: unknown }>();
  const repairedHistory = new Map<number, string>();
  const lastReplacement = new Map<string, number>();
  // A replay from the start finds every broken profile again.
  const skippedProfiles = new Set(
    initialCursor === 0 ? [] : loadSkippedScoutProfiles(connection.datasetId)
  );
  const buffer = createPullBuffer();

  // Validate the complete visible prefix before changing local data or acknowledging
  // queued intent. A later valid revision (including cleanup) repairs bad history.
  const history = readRemoteChanges(connection, adapter, initialCursor, undefined, end => {
    scannedThrough = end;
  });
  for await (const change of history) {
    assertCurrentScope();
    const key = createCanonicalDocumentKey(change.documentType, change.documentId);
    try {
      assertCanonicalDocumentPayload(change.document);
      invalidDocuments.delete(key);
      if (change.documentType === 'scout-profile') skippedProfiles.delete(change.documentId);
      if (change.document.tombstone || change.authoritativeReplacement)
        lastReplacement.set(key, change.cursor);
      buffer.retain(change);
    } catch (error) {
      buffer.discard();
      // One broken profile must not stop everyone's reports. Keep the last good copy
      // and report it. Broken reports and restored records still stop the sync.
      if (canSkipBrokenProfile(change)) skippedProfiles.add(change.documentId);
      else invalidDocuments.set(key, { record: summarizeTeamRecord(change.document), error });
      repairedHistory.set(change.cursor, await fingerprintChange(change));
    }
    validatedCursor = change.cursor;
  }
  if (invalidDocuments.size > 0) {
    const broken = [...invalidDocuments.values()];
    const [first] = broken;
    throw new BrokenTeamRecordsError(
      broken.map(({ record }) => record),
      first?.error instanceof Error ? first.error.message : 'A shared record is broken.'
    );
  }

  // Only apply the validated prefix. New appends belong to the next pull.
  const changes =
    buffer.rows ?? readRemoteChanges(connection, adapter, initialCursor, validatedCursor);
  let cursor = initialCursor;
  let pulledCount = 0;
  const received = collectReceivedChanges(connection);
  try {
    for await (const change of changes) {
      assertCurrentScope();
      cursor = change.cursor;
      try {
        assertCanonicalDocumentPayload(change.document);
      } catch (error) {
        // Privileged backend access can repair history directly. Do not silently skip
        // newly malformed content if it differs from the revision we actually checked.
        if (repairedHistory.get(change.cursor) !== await fingerprintChange(change)) throw error;
        continue;
      }
      // A cleanup can precede a repair by many pages. Preserve the pending
      // version against the final replacement, before any earlier one erases it.
      const key = createCanonicalDocumentKey(change.documentType, change.documentId);
      if (change.cursor < (lastReplacement.get(key) ?? 0)) {
        if (change.document.tombstone || change.authoritativeReplacement) continue;
        // A queued profile references the live tables. A superseded revision
        // must not merge into that work or trigger a name collision first.
        if (change.documentType === 'scout-profile' && await hasPendingProfile(connection, change.documentId))
          continue;
      }
      const { document } = change;
      const isNew = document.revision > loadSeenRevision(connection, document);
      const isOwn = document.updatedByDeviceId === connection.deviceId;
      // Application/storage errors are not payload validation errors and must propagate.
      if (!(await applyRemoteChange(connection, change))) continue;
      // Skip this device's own upload coming back.
      if (isOwn && !isNew) continue;
      pulledCount += 1;
      // List everything in a download from the start. It can bring back records this device removed.
      if (isNew || initialCursor === 0) received.add(document);
    }
  } finally {
    // Save even if the sync stops partway. These changes are already on the device, so the next
    // sync won't see them as new.
    if (loadRemoteSyncConnection()?.deviceId === connection.deviceId) received.save();
  }
  if (cursor !== validatedCursor) {
    throw new Error('Remote sync history changed during catch-up. Retry syncing.');
  }
  await submitPreservedEdits(connection, adapter);
  // Never overwrite a scope-widening reset with progress from an old replica.
  assertCurrentScope();
  cursor = Math.max(cursor, scannedThrough);
  // Save the notice first: once the cursor moves on, the profile isn't read again.
  saveSkippedScoutProfiles(connection.datasetId, [...skippedProfiles]);
  saveSyncCursor(connection.datasetId, cursor);
  return { pulledCount, cursor, needsFollowUp: buffer.needsFollowUp };
}

function canSkipBrokenProfile(change: CanonicalSyncChange<unknown>): boolean {
  return (
    change.documentType === 'scout-profile' &&
    change.document.documentType === change.documentType &&
    change.document.documentId === change.documentId &&
    change.document.tombstone === false &&
    !change.authoritativeReplacement
  );
}

async function fingerprintChange(change: CanonicalSyncChange<unknown>): Promise<string> {
  // JSON turns NaN and Infinity into null. Label every value with its type, so a
  // damaged record never gets the same fingerprint as a different one.
  const ancestors = new Set<object>();
  const encode = (value: unknown): unknown => {
    if (value === null) return ['null'];
    switch (typeof value) {
      case 'undefined': return ['undefined'];
      case 'string': return ['string', value];
      case 'boolean': return ['boolean', value];
      case 'number': return ['number', Object.is(value, -0) ? '-0' : String(value)];
      case 'object': {
        if (ancestors.has(value)) throw new Error('Remote sync history contains cyclic data.');
        ancestors.add(value);
        try {
          if (Array.isArray(value)) return ['array', Array.from(value, encode)];
          if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
            // Backend SDKs return native timestamp, byte and reference values.
            // Their public JSON representation permits identity checks without
            // treating the original non-JSON payload as valid application data.
            const native = value as { toJSON?: () => unknown; constructor?: { name?: string } };
            if (typeof native.toJSON !== 'function') {
              throw new Error('Remote sync history contains an unsupported provider value.');
            }
            return ['native', Object.prototype.toString.call(value), native.constructor?.name,
              encode(native.toJSON())];
          }
          return ['object', Object.keys(value).sort().map(key =>
            [key, encode((value as Record<string, unknown>)[key])])];
        } finally {
          ancestors.delete(value);
        }
      }
      default: throw new Error('Remote sync history contains an unsupported value.');
    }
  };
  const bytes = new TextEncoder().encode(JSON.stringify(encode(change)));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function* readRemoteChanges(
  connection: RemoteSyncConnection,
  adapter: JoinedDatasetClient,
  afterCursor: number,
  throughCursor = Number.POSITIVE_INFINITY,
  onDrained?: (cursor: number) => void
): AsyncGenerator<CanonicalSyncChange<unknown>> {
  let cursor = afterCursor;
  let hasMore = true;

  while (hasMore && cursor < throughCursor) {
    const result = await adapter.pullChanges<unknown>({
      datasetId: connection.datasetId,
      deviceId: connection.deviceId,
      afterCursor: cursor,
      pageSize: CHANGE_PAGE_SIZE,
      ...(Number.isFinite(throughCursor) ? { throughCursor } : {}),
      eventKeys: connection.eventSyncScope.mode === 'selected'
        ? connection.eventSyncScope.eventKeys
        : undefined,
    });

    for (const change of result.changes) {
      if (change.cursor > throughCursor) return;
      if (!Number.isSafeInteger(change.cursor) || change.cursor <= cursor) {
        throw new Error('Remote sync history is not ordered. Retry syncing.');
      }
      yield change;
      cursor = change.cursor;
    }

    hasMore = result.hasMore;
    if (!hasMore && result.scannedThrough !== undefined) {
      if (!Number.isSafeInteger(result.scannedThrough) || result.scannedThrough < cursor)
        throw new Error('Invalid remote sync boundary.');
      onDrained?.(result.scannedThrough);
    }
    if (hasMore && result.changes.length === 0) {
      throw new Error('Remote sync history did not advance. Retry syncing.');
    }
  }
}

async function applyRemoteChange(
  connection: RemoteSyncConnection,
  change: CanonicalSyncChange<unknown>
): Promise<boolean> {
  if (change.documentType === 'match-scouting-entry') {
    return applyRemoteScoutingEntryChange(
      connection,
      change as CanonicalSyncChange<ScoutingEntryBase<Record<string, unknown>>>
    );
  }

  if (change.documentType === 'pit-scouting-entry') {
    return applyRemotePitReportChange(connection, change as CanonicalSyncChange<PitReportPayload>);
  }

  if (change.documentType === 'scout-profile') {
    return applyRemoteScoutProfileChange(
      connection,
      change as CanonicalSyncChange<ScoutProfileSyncPayload>
    );
  }

  return false;
}

async function applyRemoteScoutingEntryChange(
  connection: RemoteSyncConnection,
  change: CanonicalSyncChange<ScoutingEntryBase<Record<string, unknown>>>
): Promise<boolean> {
  if (change.documentType !== 'match-scouting-entry') {
    return false;
  }

  const document = change.document as ScoutingEntrySyncDocument;

  if (!eventSyncScopeIncludes(connection.eventSyncScope, document.scopeKey ?? '')) {
    return false;
  }

  if (change.authoritativeReplacement || document.tombstone) {
    return applyReplacement(connection, document, change.cursor);
  }

  // Widening scope replays this device's own entries after local pruning.
  if (await applyRemoteScoutingEntryIfNewer(document.payload)) {
    await rememberAppliedDocument(connection, document);
    markRemoteSyncDocumentsSynced(connection.datasetId, [document.documentId]);
    return true;
  }

  return false;
}

/** The photo of a report that was held for review and has now been approved. */
async function takeHeldPhoto(
  port: PitReportSyncPort,
  { documentId, payload }: CanonicalSyncDocument
): Promise<string | undefined> {
  const { robotPhotoId, timestamp } = payload as PitReportPayload;
  return robotPhotoId ? undefined : port.takeHeldPhoto(documentId, timestamp);
}

function withPhoto(report: PitScoutingEntryBase, photo: string | undefined): PitScoutingEntryBase {
  return photo && !report.robotPhoto ? { ...report, robotPhoto: photo } : report;
}

async function applyRemotePitReportChange(
  connection: RemoteSyncConnection,
  change: CanonicalSyncChange<PitReportPayload>
): Promise<boolean> {
  const port = getPitReportSyncPort();
  const { document } = change;
  const { documentId, payload } = document;
  if (!port || !eventSyncScopeIncludes(connection.eventSyncScope, document.scopeKey ?? '')) {
    return false;
  }
  if (change.authoritativeReplacement || document.tombstone) {
    return applyReplacement(connection, document, change.cursor);
  }

  const { datasetId, deviceId } = connection;
  const isPending = async () =>
    (
      await canonicalDocumentQueue.list({ datasetId, deviceId, documentType: 'pit-scouting-entry' })
    ).some(item => item.documentId === documentId);
  const before = await port.load(documentId);
  const beforePayload = before && createPitReportDocumentCandidate(before).payload;
  // If this device has nothing of its own to add, take the team's copy exactly as it is, so
  // answers a teammate cleared are cleared here too.
  const hasOwnWork =
    (await isPending()) ||
    (beforePayload !== undefined && !(await isAppliedCopy(connection, document, beforePayload)));
  const heldPhoto = await takeHeldPhoto(port, document);

  await port.update(documentId, current => {
    if (!current) return withPhoto(toLocalPitReport(undefined, payload), heldPhoto);
    const local = createPitReportDocumentCandidate(current).payload;
    const isSameAsBefore =
      beforePayload !== undefined && pitReportPayloadsEqual(local, beforePayload);
    return withPhoto(
      toLocalPitReport(
        current,
        hasOwnWork || !isSameAsBefore ? mergePitReportPayloads(payload, local) : payload
      ),
      heldPhoto
    );
  });
  await rememberAppliedDocument(connection, document);
  if (!(await isPending())) markRemoteSyncDocumentsSynced(datasetId, [documentId]);
  return true;
}

async function hasPendingProfile(connection: RemoteSyncConnection, documentId: string) {
  const { datasetId, deviceId } = connection;
  return (
    await canonicalDocumentQueue.list({ datasetId, deviceId, documentType: 'scout-profile' })
  ).some(item => item.documentId === documentId);
}

async function applyRemoteScoutProfileChange(
  connection: RemoteSyncConnection,
  change: CanonicalSyncChange<ScoutProfileSyncPayload>
): Promise<boolean> {
  const scoutProfiles = getScoutProfileSyncPort();
  const document = change.document as ScoutProfileSyncDocument;

  if (change.authoritativeReplacement || document.tombstone) {
    return applyReplacement(connection, document, change.cursor);
  }

  // If this device's first upload of a profile succeeded but the response was lost, the profile
  // comes back as if someone else sent it. Let the upload retry instead of reporting a name clash.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const localProfile = await scoutProfiles.loadProfile(document.payload.scout.name);
    if (localProfile && !isScoutProfileIdentityBound(connection.datasetId, document.documentId)) {
      if (document.updatedByDeviceId === connection.deviceId) return false;
      const collision = recordScoutNameCollision({
        datasetId: connection.datasetId,
        documentId: document.documentId,
        localName: localProfile.scout.name,
        remoteName: document.payload.scout.name,
      });
      throw new ScoutNameCollisionError(collision);
    }

    const hasQueuedLocalProfile = await hasPendingProfile(connection, document.documentId);

    let payload = document.payload;
    if (localProfile && hasQueuedLocalProfile) {
      const reconciliation = reconcileScoutProfile(document.payload, localProfile);
      if (reconciliation.status === 'manual-conflict') {
        throw new Error(reconciliation.conflict.message);
      }
      payload = reconciliation.payload;
    }
    if (!await scoutProfiles.applyRemoteProfileIfUnchanged(payload, localProfile)) continue;
    await rememberAppliedDocument(connection, document);
    markScoutProfileIdentityBound(connection.datasetId, document.documentId);
    if (!hasQueuedLocalProfile) {
      markRemoteSyncDocumentsSynced(connection.datasetId, [`scout-profile:${document.documentId}`]);
    }
    return true;
  }
  throw new Error('Scout profile changed during catch-up. Retry syncing.');
}

async function applyReplacement(
  connection: RemoteSyncConnection,
  document: CanonicalSyncDocument,
  cursor: number,
  submitted?: CanonicalDocumentQueueItem
) {
  return applyPreservingPendingEdit(
    connection,
    document,
    cursor,
    async expected => {
      if (document.documentType === 'match-scouting-entry') {
        await applyRemoteScoutingEntryChanges([
          document.tombstone
            ? { operation: 'delete', documentId: document.documentId }
            : { operation: 'upsert', entry: (document as ScoutingEntrySyncDocument).payload },
        ]);
        return;
      }
      if (document.documentType === 'pit-scouting-entry') {
        const port = getPitReportSyncPort();
        if (!port) return;
        const payload = document.payload as PitReportPayload;
        const heldPhoto = document.tombstone ? undefined : await takeHeldPhoto(port, document);
        await port.update(document.documentId, current =>
          document.tombstone ? null : withPhoto(toLocalPitReport(current, payload), heldPhoto)
        );
        return;
      }
      const profiles = getScoutProfileSyncPort();
      const changed = new Error('Scout profile changed before replacement. Retry sync.');
      if (document.tombstone) {
        await profiles.archiveProfile(document.documentId, current => {
          if (!scoutProfilePayloadsEqual(current, expected)) throw changed;
        });
      } else {
        if (
          !(await profiles.applyRemoteProfileIfUnchanged(
            document.payload as ScoutProfileSyncPayload,
            expected
          ))
        )
          throw changed;
        markScoutProfileIdentityBound(connection.datasetId, document.documentId);
      }
    },
    submitted
  );
}
