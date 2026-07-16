import { db, maintainScoutingEntryReplica } from '@/core/db/database';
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
  confirmDiscardUnsyncedWrites?: boolean;
  connection?: RemoteSyncConnection;
}

export interface EventSyncScopeChangeResult {
  status: 'applied' | 'confirmation-required';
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
  discardedQueueItemIds: string[];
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

  if (plan.unsyncedWriteCount > 0 && !options.confirmDiscardUnsyncedWrites) {
    return {
      status: 'confirmation-required',
      ...createEventSyncScopeChangeResultBase(plan),
      prunedRecordCount: 0,
      discardedQueueCount: 0,
    };
  }

  return applyEventSyncScopeChangePlan(plan);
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
    discardedQueueItemIds: discardedQueueItems.map(item => item.id),
    unsyncedWriteCount: unsyncedDocumentIds.size,
    scopeWasWidened: isScopeWider(previousScope, nextScope),
  };
}

export async function applyEventSyncScopeChangePlan(
  plan: EventSyncScopeChangePlan,
  connection: RemoteSyncConnection = plan.connection
): Promise<EventSyncScopeChangeResult> {
  if (plan.discardedQueueItemIds.length > 0) {
    canonicalDocumentQueue.acknowledge(plan.discardedQueueItemIds);
  }

  await maintainScoutingEntryReplica(
    plan.prunableEntries.map(entry => ({ operation: 'delete', documentId: entry.id }))
  );
  forgetRemoteSyncDocuments(
    connection.datasetId,
    plan.prunableEntries.map(entry => entry.id)
  );

  saveRemoteSyncConnection({
    ...connection,
    eventSyncScope: plan.nextScope,
  });

  if (plan.scopeWasWidened) {
    resetSyncCursor(connection.datasetId);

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
    discardedQueueCount: plan.discardedQueueItemIds.length,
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
