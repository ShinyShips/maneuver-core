import { archiveScoutingEntryReplica, db } from '@/core/db/database';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import {
  loadRemoteSyncConnection,
  saveRemoteSyncConnection,
  type RemoteSyncConnection,
} from './remoteSyncConnection';
import { resetSyncCursor } from './remoteSyncCursor';
import {
  forgetRemoteSyncDocuments,
  isRemoteSyncDocumentKnownSynced,
} from './remoteSyncDocumentStatus';
import {
  canonicalDocumentQueue,
  enqueueScoutingEntryUpsert,
  type MatchScoutingQueueItem,
} from './canonicalDocumentQueue';
import {
  createEventSyncScope,
  eventSyncScopeIncludes,
  type EventSyncScope,
} from './eventSyncScopeModel';

export { createEventSyncScope, eventSyncScopeIncludes } from './eventSyncScopeModel';
export type { EventSyncScope } from './eventSyncScopeModel';

export interface EventSyncScopeChangeOptions {
  confirmation?: string;
  connection?: RemoteSyncConnection;
}

export interface EventSyncScopeChangeResult {
  status: 'applied' | 'confirmation-required';
  /** In-memory snapshot of the reviewed impact. Never persist or log it. */
  confirmation?: string;
  reviewChanged?: boolean;
  previousScope: EventSyncScope;
  nextScope: EventSyncScope;
  prunableRecordCount: number;
  unsyncedWriteCount: number;
  prunedRecordCount: number;
  discardedQueueCount: number;
}

export interface EventSyncScopeChangePlan {
  connection: RemoteSyncConnection;
  previousScope: EventSyncScope;
  nextScope: EventSyncScope;
  localEntries: ScoutingEntryBase<Record<string, unknown>>[];
  prunableEntries: ScoutingEntryBase<Record<string, unknown>>[];
  discardedQueueItems: MatchScoutingQueueItem[];
  unsyncedWriteCount: number;
  scopeWasWidened: boolean;
}

export interface ScopedOnlineExportSelection {
  eventKeys?: string[];
}

export function getEventSyncScope(
  connection: RemoteSyncConnection | null = loadRemoteSyncConnection()
): EventSyncScope {
  return connection?.eventSyncScope ?? createEventSyncScope();
}

export async function updateEventSyncScope(
  eventKeys: readonly string[] | undefined,
  options: EventSyncScopeChangeOptions = {}
): Promise<EventSyncScopeChangeResult> {
  const plan = await planEventSyncScopeChange(eventKeys, options.connection);

  return reviewScopeDiscard(plan, options.confirmation) ?? applyEventSyncScopeChangePlan(plan);
}

export function reviewScopeDiscard(
  plan: EventSyncScopeChangePlan,
  reviewed: string | undefined,
  mode: 'joined' | 'joining' = 'joined'
): EventSyncScopeChangeResult | undefined {
  if (!plan.unsyncedWriteCount) return;
  // Join retries generate a fresh candidate device ID before admission.
  const confirmation = JSON.stringify([
    plan.connection.datasetId,
    mode === 'joined' ? plan.connection.deviceId : null,
    plan.previousScope,
    plan.nextScope,
    plan.prunableEntries,
    plan.discardedQueueItems.map(item => [item.id, item.writeToken ?? item.document]),
    plan.unsyncedWriteCount,
  ]);
  if (reviewed === confirmation) return;
  return {
    status: 'confirmation-required',
    confirmation,
    reviewChanged: reviewed !== undefined,
    ...createEventSyncScopeChangeResultBase(plan),
    prunedRecordCount: 0,
    discardedQueueCount: 0,
  };
}

export async function planEventSyncScopeChange(
  eventKeys: readonly string[] | undefined,
  connection: RemoteSyncConnection | null = loadRemoteSyncConnection()
): Promise<EventSyncScopeChangePlan> {
  if (!connection) {
    throw new Error('Join a Team dataset before editing Event sync scope.');
  }

  const previousScope = connection.eventSyncScope;
  const nextScope = createEventSyncScope(eventKeys);
  const localEntries = (await db.scoutingData.toArray()) as ScoutingEntryBase<
    Record<string, unknown>
  >[];
  const prunableEntries = localEntries.filter(
    entry => !eventSyncScopeIncludes(nextScope, entry.eventKey)
  );
  const queuedItems = canonicalDocumentQueue.list({
    datasetId: connection.datasetId,
    deviceId: connection.deviceId,
    documentType: 'match-scouting-entry',
  }) as MatchScoutingQueueItem[];
  const discardedQueueItems = queuedItems.filter(item => {
    const scopeKey = item.document.scopeKey ?? item.document.payload.eventKey;
    return !scopeKey || !eventSyncScopeIncludes(nextScope, scopeKey);
  });
  const unsyncedDocumentIds = new Set(discardedQueueItems.map(item => item.documentId));
  prunableEntries.forEach(entry => {
    if (!isRemoteSyncDocumentKnownSynced(connection.datasetId, entry.id)) {
      unsyncedDocumentIds.add(entry.id);
    }
  });

  return {
    connection,
    previousScope,
    nextScope,
    localEntries,
    prunableEntries,
    discardedQueueItems,
    unsyncedWriteCount: unsyncedDocumentIds.size,
    scopeWasWidened: isScopeWider(previousScope, nextScope),
  };
}

export async function applyEventSyncScopeChangePlan(
  plan: EventSyncScopeChangePlan,
  connection: RemoteSyncConnection = plan.connection
): Promise<EventSyncScopeChangeResult> {
  if (plan.prunableEntries.length) {
    // Recheck inside the deletion transaction, including after async join admission.
    const expected = new Map(plan.prunableEntries.map(entry => [entry.id, JSON.stringify(entry)]));
    await archiveScoutingEntryReplica([...expected.keys()], entries => {
      if (entries.some(entry => JSON.stringify(entry) !== expected.get(entry.id))) {
        throw new Error('Local records changed. Review the scope change again.');
      }
    });
  }
  if (plan.discardedQueueItems.length) {
    canonicalDocumentQueue.acknowledgeUnchanged(plan.discardedQueueItems);
  }
  forgetRemoteSyncDocuments(
    connection.datasetId,
    plan.prunableEntries.map(entry => entry.id)
  );

  if (plan.scopeWasWidened) {
    resetSyncCursor(connection.datasetId);
  }

  // Publish the connection only after invalidating the old cursor. Connection
  // listeners may start the next sync immediately.
  saveRemoteSyncConnection({
    ...connection,
    eventSyncScope: plan.nextScope,
  });

  if (plan.scopeWasWidened) {
    for (const entry of plan.localEntries) {
      if (
        !eventSyncScopeIncludes(plan.previousScope, entry.eventKey) &&
        eventSyncScopeIncludes(plan.nextScope, entry.eventKey)
      ) {
        enqueueScoutingEntryUpsert(entry);
      }
    }
  }

  return {
    status: 'applied',
    ...createEventSyncScopeChangeResultBase(plan),
    prunedRecordCount: plan.prunableEntries.length,
    discardedQueueCount: plan.discardedQueueItems.length,
  };
}

export function getScopedOnlineExportDefault(
  connection: RemoteSyncConnection | null = loadRemoteSyncConnection()
): ScopedOnlineExportSelection {
  const scope = getEventSyncScope(connection);
  return scope.mode === 'all' ? {} : { eventKeys: [...scope.eventKeys] };
}

export function createScopedOnlineExportSelection(
  eventKeys?: readonly string[]
): ScopedOnlineExportSelection {
  const scope = createEventSyncScope(eventKeys);
  return scope.mode === 'all' ? {} : { eventKeys: [...scope.eventKeys] };
}

function isScopeWider(previousScope: EventSyncScope, nextScope: EventSyncScope): boolean {
  if (previousScope.mode === 'all') {
    return false;
  }

  if (nextScope.mode === 'all') {
    return true;
  }

  return nextScope.eventKeys.some(eventKey => !previousScope.eventKeys.includes(eventKey));
}

function createEventSyncScopeChangeResultBase(plan: EventSyncScopeChangePlan) {
  return {
    previousScope: plan.previousScope,
    nextScope: plan.nextScope,
    prunableRecordCount: plan.prunableEntries.length,
    unsyncedWriteCount: plan.unsyncedWriteCount,
  };
}
