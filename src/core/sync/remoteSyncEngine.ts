import { preserveBrowserRestoreEdit, submitPreservedEdits } from './browserRestoreEdits';
import { MATCH_UPLOAD_BATCH_SIZE } from './matchUpload';
import type {
  CanonicalSyncChange,
  JoinedDatasetClient,
  JoinedDatasetOverview,
} from './types';
import { applyRemoteScoutingEntryChanges, applyRemoteScoutingEntryIfNewer, db } from '@/core/db/database';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { loadRemoteSyncConnection, type RemoteSyncConnection } from './remoteSyncConnection';
import {
  canonicalDocumentQueue,
  type MatchScoutingQueueItem,
  type ScoutProfileQueueItem,
} from './canonicalDocumentQueue';
import type { ScoutingEntrySyncDocument } from './scoutingEntryDocuments';
import { loadSyncCursor, loadSyncCursorEpoch, saveSyncCursor } from './remoteSyncCursor';
import { markRemoteSyncDocumentsSynced } from './remoteSyncDocumentStatus';
import { createScoutRemoteSyncClientForConnection } from './remoteSyncClientFactory';
import { RemoteSyncDeviceRevokedError, ScoutProfileClaimConflictError } from './remoteSyncErrors';
import { disconnectRemoteSyncDeviceIfRevoked } from './remoteSyncRevocation';
import { preservePostRejoinRecoveryData } from './rejoinRecoveryPreparation';
import { assertCanonicalDocumentPayload } from './canonicalDocumentValidation';
import { createCanonicalDocumentKey } from './canonicalDocumentIdentity';
import { eventSyncScopeIncludes } from './eventSyncScopeModel';
import {
  createScoutProfileSyncDocumentCandidate,
  reconcileScoutProfile,
  type ScoutProfileSyncDocument,
  type ScoutProfileSyncPayload,
} from './scoutProfileDocuments';
import { getScoutProfileSyncPort } from './scoutProfileSyncPort';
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
    disconnectRemoteSyncDeviceIfRevoked(error, connection);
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
    const pushedScoutProfileCount = await pushQueuedScoutProfiles(connection, adapter);
    assertCurrentScope();
    const pushedCount = entries.count + pushedScoutProfileCount;
    // Only advance past our own validated, applied change. A gap, a concurrent
    // cursor update, profile work or multi-pass replay still needs a fresh pull.
    const acknowledgedCursor =
      !initialPullResult.needsFollowUp &&
      pushedScoutProfileCount === 0 &&
      entries.nextCursor !== undefined &&
      loadSyncCursor(connection.datasetId) === initialPullResult.cursor
        ? entries.nextCursor
        : undefined;
    if (acknowledgedCursor !== undefined) saveSyncCursor(connection.datasetId, acknowledgedCursor);
    const finalPullResult =
      (pushedCount > 0 && acknowledgedCursor === undefined) || initialPullResult.needsFollowUp
        ? await pullRemoteChanges(connection, adapter, assertCurrentScope)
        : undefined;
    const queueHealth = canonicalDocumentQueue.getHealth();
    canonicalDocumentQueue.setHealth({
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
    disconnectRemoteSyncDeviceIfRevoked(error, connection);
    canonicalDocumentQueue.setHealth({
      ...canonicalDocumentQueue.getHealth(),
      state:
        error instanceof RemoteSyncDeviceRevokedError || error instanceof ScoutNameCollisionError
          ? 'blocked'
          : typeof navigator !== 'undefined' && navigator.onLine
            ? 'error'
            : 'offline',
      blockedReason: error instanceof Error ? error.message : 'Remote sync failed.',
    });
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
  }) as MatchScoutingQueueItem[];

  const snapshot = list();
  let count = 0;
  for (let offset = 0; offset < snapshot.length; offset += MATCH_UPLOAD_BATCH_SIZE) {
    assertCurrentScope();
    const batch = snapshot.slice(offset, offset + MATCH_UPLOAD_BATCH_SIZE);
    if (offset > 0) {
      const current = new Map(list().map(item => [item.id, item]));
      // Leave replacements for the next sync instead of sending stale edits.
      if (batch.some(item => {
        const next = current.get(item.id);
        return !next || next.writeToken !== item.writeToken || next.queuedAt !== item.queuedAt;
      })) break;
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
  canonicalDocumentQueue.markAttempted(queueItems.map(item => item.id));
  const result = await adapter.pushDocuments<ScoutingEntryBase<Record<string, unknown>>>({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    documents: queueItems.map(item => item.document),
  });
  assertCurrentScope();
  for (const document of result.committed) {
    assertCanonicalDocumentPayload(document);
    if (document.documentType !== 'match-scouting-entry') continue;

    if (document.tombstone) {
      const localEntry = await db.scoutingData.get(document.documentId);
      if (localEntry) {
        await applyRemoteScoutingEntryChanges([
          { operation: 'delete', documentId: document.documentId },
        ]);
      }
    } else await applyRemoteScoutingEntryIfNewer(document.payload);
  }
  canonicalDocumentQueue.acknowledgeUnchanged(queueItems);
  const stillQueued = new Set(canonicalDocumentQueue.list({
    datasetId: connection.datasetId, deviceId: connection.deviceId, documentType: 'match-scouting-entry',
  }).map(item => item.documentId));
  markRemoteSyncDocumentsSynced(
    connection.datasetId,
    queueItems.map(item => item.documentId).filter(id => !stillQueued.has(id))
  );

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

async function pushQueuedScoutProfiles(
  connection: RemoteSyncConnection,
  adapter: JoinedDatasetClient
): Promise<number> {
  const scoutProfiles = getScoutProfileSyncPort();
  const queueItems = canonicalDocumentQueue.list({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    documentType: 'scout-profile',
  }) as ScoutProfileQueueItem[];

  if (queueItems.length === 0) {
    return 0;
  }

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
  canonicalDocumentQueue.acknowledgeUnchanged(queueItems.filter(item => !queuedProfileIds.has(item.id)));

  if (queuedProfiles.length === 0) {
    return 0;
  }

  canonicalDocumentQueue.markAttempted(queuedProfiles.map(({ item }) => item.id));
  const result = await adapter.pushDocuments<ScoutProfileSyncPayload>({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    unboundScoutProfileIds: queuedProfiles
      .filter(({ item }) => !isScoutProfileIdentityBound(connection.datasetId, item.documentId))
      .map(({ item }) => item.documentId),
    documents: queuedProfiles.map(({ payload }) =>
      createScoutProfileSyncDocumentCandidate(payload)
    ),
  }).catch(error => {
    if (error instanceof ScoutProfileClaimConflictError) {
      const submitted = queuedProfiles.find(({ item }) => item.documentId === error.documentId);
      if (submitted) {
        throw new ScoutNameCollisionError(recordScoutNameCollision({
          datasetId: connection.datasetId,
          documentId: error.documentId,
          localName: submitted.payload.scout.name,
          remoteName: error.remoteName,
        }));
      }
    }
    throw error;
  });

  const appliedProfileIds = new Set<string>();
  for (const document of result.committed) {
    assertCanonicalDocumentPayload(document);
    if (document.documentType === 'scout-profile' && !document.tombstone) {
      const submitted = queuedProfiles.find(({ item }) => item.documentId === document.documentId);
      if (submitted && await scoutProfiles.applyRemoteProfileIfUnchanged(document.payload, submitted.payload)) {
        appliedProfileIds.add(document.documentId);
      }
      markScoutProfileIdentityBound(connection.datasetId, document.documentId);
    }
  }

  canonicalDocumentQueue.acknowledgeUnchanged(queuedProfiles.map(({ item }) => item));
  const stillQueued = new Set(canonicalDocumentQueue.list({
    datasetId: connection.datasetId, deviceId: connection.deviceId, documentType: 'scout-profile',
  }).map(item => item.documentId));
  markRemoteSyncDocumentsSynced(
    connection.datasetId,
    [...appliedProfileIds].filter(id => !stillQueued.has(id)).map(id => `scout-profile:${id}`)
  );

  return queuedProfiles.length;
}

const CHANGE_PAGE_SIZE = 100;
// Validate the complete history before applying anything. Keep the first
// page as objects and spill completed pages to immutable UTF-8 blobs. Fall
// back to replay on invalid history, unrelated replacements or overflow.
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
      // An incremental repair appends to the existing version. A second
      // full restore can invalidate the prefix we have already collected.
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
  const invalidDocuments = new Map<string, unknown>();
  const repairedHistory = new Map<number, string>();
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
      buffer.retain(change);
    } catch (error) {
      buffer.discard();
      invalidDocuments.set(key, error);
      repairedHistory.set(change.cursor, await fingerprintChange(change));
    }
    validatedCursor = change.cursor;
  }
  if (invalidDocuments.size > 0) throw invalidDocuments.values().next().value;

  // Only apply the validated prefix. New appends belong to the next pull.
  const changes =
    buffer.rows ?? readRemoteChanges(connection, adapter, initialCursor, validatedCursor);
  let cursor = initialCursor;
  let pulledCount = 0;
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
    // Application/storage errors are not payload validation errors and must propagate.
    const applied = await applyRemoteChange(connection, change);
    pulledCount += applied ? 1 : 0;
  }
  if (cursor !== validatedCursor) {
    throw new Error('Remote sync history changed during catch-up. Retry syncing.');
  }
  await submitPreservedEdits(connection,adapter);
  // Never overwrite a scope-widening reset with progress from an old replica.
  assertCurrentScope();
  cursor = Math.max(cursor, scannedThrough);
  saveSyncCursor(connection.datasetId, cursor);
  return { pulledCount, cursor, needsFollowUp: buffer.needsFollowUp };
}

async function fingerprintChange(change: CanonicalSyncChange<unknown>): Promise<string> {
  // JSON alone conflates non-finite provider numbers with null. Tag every value,
  // including containers, so malformed data cannot impersonate another revision.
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
    const acknowledge = await replacementAcknowledgment(connection, change);
    await applyRemoteScoutingEntryChanges([document.tombstone
      ? { operation: 'delete', documentId: document.documentId }
      : { operation: 'upsert', entry: document.payload }]);
    acknowledge();
    markRemoteSyncDocumentsSynced(connection.datasetId, [document.documentId]);
    return true;
  }

  // Widening scope replays this device's own entries after local pruning.
  if (await applyRemoteScoutingEntryIfNewer(document.payload)) {
    markRemoteSyncDocumentsSynced(connection.datasetId, [document.documentId]);
    return true;
  }

  return false;
}

async function applyRemoteScoutProfileChange(
  connection: RemoteSyncConnection,
  change: CanonicalSyncChange<ScoutProfileSyncPayload>
): Promise<boolean> {
  const scoutProfiles = getScoutProfileSyncPort();
  const document = change.document as ScoutProfileSyncDocument;

  if (change.authoritativeReplacement && !document.tombstone) {
    const acknowledge = await replacementAcknowledgment(connection, change);
    await scoutProfiles.applyRemoteProfile(document.payload);
    acknowledge();
    markScoutProfileIdentityBound(connection.datasetId, document.documentId);
    markRemoteSyncDocumentsSynced(connection.datasetId, [`scout-profile:${document.documentId}`]);
    return true;
  }

  if (document.tombstone) {
    const acknowledge = await replacementAcknowledgment(connection, change);
    await scoutProfiles.deleteRemoteProfile(document.documentId);
    acknowledge();
    markRemoteSyncDocumentsSynced(connection.datasetId, [`scout-profile:${document.documentId}`]);
    return true;
  }

  // Replay bound profiles, but leave a first upload with a lost response to
  // retry its own claim. Its echo isn't a collision with a different scout.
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

    const hasQueuedLocalProfile = canonicalDocumentQueue
      .list({
        datasetId: connection.datasetId,
        deviceId: connection.deviceId,
        documentType: 'scout-profile',
      })
      .some(item => item.documentId === document.documentId);

    let payload = document.payload;
    if (localProfile && hasQueuedLocalProfile) {
      const reconciliation = reconcileScoutProfile(document.payload, localProfile);
      if (reconciliation.status === 'manual-conflict') {
        throw new Error(reconciliation.conflict.message);
      }
      payload = reconciliation.payload;
    }
    if (!await scoutProfiles.applyRemoteProfileIfUnchanged(payload, localProfile)) continue;
    markScoutProfileIdentityBound(connection.datasetId, document.documentId);
    if (!hasQueuedLocalProfile) {
      markRemoteSyncDocumentsSynced(connection.datasetId, [`scout-profile:${document.documentId}`]);
    }
    return true;
  }
  throw new Error('Scout profile changed during catch-up. Retry syncing.');
}

async function replacementAcknowledgment(
  connection: RemoteSyncConnection,
  change: CanonicalSyncChange
) {
  if (change.authoritativeReplacement?.kind === 'restore-review' ||
      (change.authoritativeReplacement?.kind === 'restore' &&
       change.authoritativeReplacement.sourceId.startsWith('browser-'))) {
    const pending = await preserveBrowserRestoreEdit(connection, change);
    return () => canonicalDocumentQueue.acknowledgeUnchanged(pending);
  }
  const { document } = change;
  return () => canonicalDocumentQueue.acknowledge(canonicalDocumentQueue.list({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
  }).filter(item => item.documentType === document.documentType &&
    item.documentId === document.documentId).map(item => item.id));
}
