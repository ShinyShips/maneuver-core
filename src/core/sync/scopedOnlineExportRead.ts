import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { createCanonicalDocumentKey } from './canonicalDocumentIdentity';
import { createEventSyncScope, eventSyncScopeIncludes } from './eventSyncScopeModel';
import {
  createScopedOnlineExportSelection,
  getScopedOnlineExportDefault,
  type ScopedOnlineExportSelection,
} from './eventSyncScope';
import {
  createJoinDatasetInputFromConnection,
  loadRemoteSyncConnection,
  type RemoteSyncConnection,
} from './remoteSyncConnection';
import type { CanonicalSyncDocument, RemoteSyncClientAdapter } from './types';
import { disconnectRemoteSyncDeviceIfRevoked } from './remoteSyncRevocation';
import { RemoteSyncDeviceNotJoinedError } from './remoteSyncErrors';

export interface ScopedOnlineScoutingEntriesRead {
  selection: ScopedOnlineExportSelection;
  documents: CanonicalSyncDocument<ScoutingEntryBase<Record<string, unknown>>>[];
  entries: ScoutingEntryBase<Record<string, unknown>>[];
}

export interface OnlineCanonicalDocumentsRead {
  documents: CanonicalSyncDocument[];
}

export async function readScopedOnlineScoutingEntries(
  adapter: RemoteSyncClientAdapter,
  requestedEventKeys?: readonly string[]
): Promise<ScopedOnlineScoutingEntriesRead> {
  const connection = loadRemoteSyncConnection();

  if (!connection) {
    throw new Error('Join a Team dataset before reading a scoped online export.');
  }

  const selection = requestedEventKeys
    ? createScopedOnlineExportSelection(requestedEventKeys)
    : getScopedOnlineExportDefault(connection);
  const exportScope = createEventSyncScope(selection.eventKeys);
  const remoteRead = await readOnlineCanonicalDocumentsForConnection(adapter, connection);
  const documents = remoteRead.documents.filter(
    (document): document is CanonicalSyncDocument<ScoutingEntryBase<Record<string, unknown>>> =>
      document.documentType === 'match-scouting-entry' &&
      eventSyncScopeIncludes(exportScope, document.scopeKey ?? '')
  );

  return {
    selection,
    documents,
    entries: documents.map(document => document.payload),
  };
}

export async function readOnlineCanonicalDocuments(
  adapter: RemoteSyncClientAdapter
): Promise<OnlineCanonicalDocumentsRead> {
  const connection = loadRemoteSyncConnection();

  if (!connection) {
    throw new Error('Join a Team dataset before reading an online dataset export.');
  }

  return readOnlineCanonicalDocumentsForConnection(adapter, connection);
}

async function readOnlineCanonicalDocumentsForConnection(
  adapter: RemoteSyncClientAdapter,
  connection: RemoteSyncConnection
): Promise<OnlineCanonicalDocumentsRead> {
  const documentsByKey = new Map<string, CanonicalSyncDocument>();
  let cursor = 0;
  let hasMore = true;
  let initialJoinAttempted = false;

  while (hasMore) {
    try {
      const result = await adapter.pullChanges({
        datasetId: connection.datasetId,
        deviceId: connection.deviceId,
        afterCursor: cursor,
        pageSize: 100,
      });

      for (const change of result.changes) {
        cursor = Math.max(cursor, change.cursor);
        const documentKey = createCanonicalDocumentKey(change.documentType, change.documentId);

        if (change.document.tombstone) {
          documentsByKey.delete(documentKey);
        } else {
          documentsByKey.set(documentKey, change.document);
        }
      }

      hasMore = result.hasMore;
    } catch (error) {
      if (error instanceof RemoteSyncDeviceNotJoinedError && !initialJoinAttempted) {
        initialJoinAttempted = true;
        await adapter.joinDataset(createJoinDatasetInputFromConnection(connection));
        continue;
      }
      disconnectRemoteSyncDeviceIfRevoked(error, connection);
      throw error;
    }
  }

  return {
    documents: [...documentsByKey.values()].sort((left, right) =>
      createCanonicalDocumentKey(left.documentType, left.documentId).localeCompare(
        createCanonicalDocumentKey(right.documentType, right.documentId)
      )
    ),
  };
}
