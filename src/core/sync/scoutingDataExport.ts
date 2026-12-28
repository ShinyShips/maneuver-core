import { db } from '@/core/db/database';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { getScopedOnlineExportDefault } from './eventSyncScope';
import { createScoutRemoteSyncClientForConnection } from './remoteSyncClientFactory';
import { loadRemoteSyncConnection } from './remoteSyncConnection';
import { canonicalDocumentQueue } from './canonicalDocumentQueue';
import {
  readOnlineCanonicalDocuments,
  readScopedOnlineScoutingEntries,
} from './scopedOnlineExportRead';
import type { CanonicalSyncDocument, JoinedDatasetClient } from './types';

const LOCAL_EXPORT_WARNING_STORAGE_KEY = 'maneuver.scoutingExport.localWarningAcknowledged';

export const SCOUTING_EXPORT_SCOPE_LABELS = {
  'device-local': "Current device's local replica",
  'scoped-online': 'Selected events from Team dataset',
  'full-online': 'Full Team dataset',
} as const;

export type ScoutingDataExportRequest =
  | { source: 'device-local' }
  | { source: 'scoped-online'; eventKeys?: readonly string[] }
  | { source: 'full-online' };

export interface ScoutingDataExportOptions {
  adapter?: Pick<JoinedDatasetClient, 'pullChanges'>;
}

export interface HumanReadableScoutingDataExport {
  formatVersion: 1;
  exportedAt: string;
  scope:
    | {
        kind: 'device-local';
        label: (typeof SCOUTING_EXPORT_SCOPE_LABELS)['device-local'];
        completeForRequestedScope: false;
      }
    | {
        kind: 'scoped-online';
        label: (typeof SCOUTING_EXPORT_SCOPE_LABELS)['scoped-online'];
        completeForRequestedScope: true;
        eventKeys: string[];
        allEvents: boolean;
      }
    | {
        kind: 'full-online';
        label: (typeof SCOUTING_EXPORT_SCOPE_LABELS)['full-online'];
        completeForRequestedScope: true;
      };
  warnings: {
    incompleteLocalReplica: boolean;
    unsyncedLocalChanges: number;
  };
  canonicalDocuments: CanonicalSyncDocument[];
  entries: ScoutingEntryBase<Record<string, unknown>>[];
}

export async function createScoutingDataExport(
  request: ScoutingDataExportRequest,
  options: ScoutingDataExportOptions = {}
): Promise<HumanReadableScoutingDataExport> {
  if (request.source !== 'device-local') {
    const connection = loadRemoteSyncConnection();

    if (!connection) {
      const exportKind =
        request.source === 'scoped-online' ? 'Scoped online export' : 'Online dataset export';
      throw new Error(`Join a Team dataset before starting ${exportKind}.`);
    }

    const scopedEventKeys =
      request.source === 'scoped-online'
        ? (request.eventKeys ?? getScopedOnlineExportDefault(connection).eventKeys)
        : undefined;

    const adapter = options.adapter ?? createScoutRemoteSyncClientForConnection(connection);
    let canonicalDocuments: CanonicalSyncDocument[];
    let scope: HumanReadableScoutingDataExport['scope'];

    if (request.source === 'full-online') {
      canonicalDocuments = (await readOnlineCanonicalDocuments(adapter)).documents;
      scope = {
        kind: 'full-online',
        label: SCOUTING_EXPORT_SCOPE_LABELS['full-online'],
        completeForRequestedScope: true,
      };
    } else {
      const remoteRead = await readScopedOnlineScoutingEntries(adapter, scopedEventKeys);
      canonicalDocuments = remoteRead.documents;
      scope = {
        kind: 'scoped-online',
        label: SCOUTING_EXPORT_SCOPE_LABELS['scoped-online'],
        completeForRequestedScope: true,
        eventKeys: remoteRead.selection.eventKeys ?? [],
        allEvents: remoteRead.selection.eventKeys === undefined,
      };
    }

    const entries = canonicalDocuments
      .filter(
        (document): document is CanonicalSyncDocument<ScoutingEntryBase<Record<string, unknown>>> =>
          document.documentType === 'match-scouting-entry'
      )
      .map(document => document.payload);

    return {
      formatVersion: 1,
      exportedAt: new Date().toISOString(),
      scope,
      warnings: {
        incompleteLocalReplica: false,
        unsyncedLocalChanges: 0,
      },
      canonicalDocuments,
      entries,
    };
  }

  const entries = (await db.scoutingData.toArray()) as ScoutingEntryBase<Record<string, unknown>>[];
  const connection = loadRemoteSyncConnection();
  const unsynced = await canonicalDocumentQueue.list({
    datasetId: connection?.datasetId,
    deviceId: connection?.deviceId,
    documentType: 'match-scouting-entry',
  });

  return {
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    scope: {
      kind: request.source,
      label: SCOUTING_EXPORT_SCOPE_LABELS['device-local'],
      completeForRequestedScope: false,
    },
    warnings: {
      incompleteLocalReplica: true,
      unsyncedLocalChanges: unsynced.length,
    },
    canonicalDocuments: [],
    entries,
  };
}

export function isLocalScoutingExportWarningAcknowledged(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.localStorage.getItem(LOCAL_EXPORT_WARNING_STORAGE_KEY) === 'true'
  );
}

export function acknowledgeLocalScoutingExportWarning(): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(LOCAL_EXPORT_WARNING_STORAGE_KEY, 'true');
  }
}
