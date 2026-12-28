import { archiveScoutingEntryReplica, db } from '@/core/db/database';
import { isDemoRecord } from '../lib/demoEvent';
import type { PitScoutingEntryBase } from '@/core/types/pit-scouting';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { isPitPhotoShared } from './pitPhotoStatus';
import { getPitReportSyncPort } from './pitReportSyncPort';
import {
  loadRemoteSyncConnection,
  saveRemoteSyncConnection,
  type RemoteSyncConnection,
} from './remoteSyncConnection';
import { resetSyncCursor } from './remoteSyncCursor';
import {
  forgetRemoteSyncDocuments,
  isRemoteSyncDocumentKnownSynced,
  markRemoteSyncDocumentUnsynced,
} from './remoteSyncDocumentStatus';
import {
  canonicalDocumentQueue,
  createScoutingEntryIntent,
  createValidPitReport,
  type CanonicalDocumentQueueIntent,
  type MatchScoutingQueueItem,
  type PitReportQueueItem,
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
  localPitReports: PitScoutingEntryBase[];
  prunablePitReports: { documentId: string; report: PitScoutingEntryBase }[];
  discardedQueueItems: (MatchScoutingQueueItem | PitReportQueueItem)[];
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
    plan.prunablePitReports,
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
  // Demo data never syncs, so this setting neither sends it nor removes it.
  const localEntries = (
    (await db.scoutingData.toArray()) as ScoutingEntryBase<Record<string, unknown>>[]
  ).filter(entry => !isDemoRecord(entry));
  const prunableEntries = localEntries.filter(
    entry => !eventSyncScopeIncludes(nextScope, entry.eventKey)
  );
  const localPitReports = ((await getPitReportSyncPort()?.loadAll()) ?? []).filter(
    report => !isDemoRecord(report)
  );
  const prunablePitReports = localPitReports.flatMap(report => {
    // A report without a usable team or event never syncs, so the setting doesn't apply to it.
    const documentId = createValidPitReport(report)?.documentId;
    return documentId && !eventSyncScopeIncludes(nextScope, report.eventKey)
      ? [{ documentId, report }]
      : [];
  });
  const queuedItems = (
    await canonicalDocumentQueue.list({
      datasetId: connection.datasetId,
      deviceId: connection.deviceId,
    })
  ).filter(
    (item): item is MatchScoutingQueueItem | PitReportQueueItem =>
      item.documentType !== 'scout-profile'
  );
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
  prunablePitReports.forEach(({ documentId, report }) => {
    if (
      !isRemoteSyncDocumentKnownSynced(connection.datasetId, documentId) ||
      !isPitPhotoShared(connection.datasetId, report)
    ) {
      unsyncedDocumentIds.add(documentId);
    }
  });

  return {
    connection,
    previousScope,
    nextScope,
    localEntries,
    prunableEntries,
    localPitReports,
    prunablePitReports,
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
  if (plan.prunablePitReports.length) {
    const expected = new Set(plan.prunablePitReports.map(({ report }) => JSON.stringify(report)));
    await getPitReportSyncPort()?.remove(
      plan.prunablePitReports.map(({ documentId }) => documentId),
      reports => {
        if (reports.some(report => !expected.has(JSON.stringify(report)))) {
          throw new Error('Local records changed. Review the scope change again.');
        }
      }
    );
  }
  if (plan.discardedQueueItems.length) {
    await canonicalDocumentQueue.acknowledgeUnchanged(plan.discardedQueueItems);
  }
  // Queue before saving the connection, so closing the app cannot separate the two. Wait to
  // announce it, because a sync that starts now would still use the old events.
  const newlyIncluded = collectNewlyIncludedWork(plan, connection);
  await canonicalDocumentQueue.enqueueAll(newlyIncluded, { announce: false });
  for (const { documentId } of newlyIncluded) {
    markRemoteSyncDocumentUnsynced(connection.datasetId, documentId);
  }
  forgetRemoteSyncDocuments(
    connection.datasetId,
    [
      ...plan.prunableEntries.map(entry => entry.id),
      ...plan.prunablePitReports.map(({ documentId }) => documentId),
    ]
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

  return {
    status: 'applied',
    ...createEventSyncScopeChangeResultBase(plan),
    prunedRecordCount: plan.prunableEntries.length + plan.prunablePitReports.length,
    discardedQueueCount: plan.discardedQueueItems.length,
  };
}

/** Records for events that weren't synced before this change. */
function collectNewlyIncludedWork(
  plan: EventSyncScopeChangePlan,
  connection: RemoteSyncConnection
): CanonicalDocumentQueueIntent[] {
  if (!plan.scopeWasWidened) return [];
  const isNew = (eventKey: string) =>
    !eventSyncScopeIncludes(plan.previousScope, eventKey) &&
    eventSyncScopeIncludes(plan.nextScope, eventKey);
  const { datasetId, deviceId } = connection;
  return [
    ...plan.localEntries
      .filter(entry => isNew(entry.eventKey))
      .map(entry => createScoutingEntryIntent(connection, entry)),
    ...plan.localPitReports.flatMap(report => {
      const document = report.eventKey && isNew(report.eventKey) && createValidPitReport(report);
      return document
        ? [
            {
              datasetId,
              deviceId,
              documentId: document.documentId,
              documentType: 'pit-scouting-entry' as const,
              operation: 'upsert' as const,
              document,
            },
          ]
        : [];
    }),
  ];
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
    prunableRecordCount: plan.prunableEntries.length + plan.prunablePitReports.length,
    unsyncedWriteCount: plan.unsyncedWriteCount,
  };
}
