import { db } from '@/core/db/database';
import { isDemoRecord, isDemoScout } from '../lib/demoEvent';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { createCanonicalDocumentKey } from './canonicalDocumentIdentity';
import {
  canonicalDocumentQueue,
  createValidPitReport,
  type CanonicalDocumentQueueIntent,
} from './canonicalDocumentQueue';
import { assertCanonicalDocumentPayload } from './canonicalDocumentValidation';
import { eventSyncScopeIncludes } from './eventSyncScopeModel';
import { getPitReportSyncPort } from './pitReportSyncPort';
import { loadRejoinRecoveryContext } from './rejoinRecoveryPreparation';
import type { RemoteSyncConnection } from './remoteSyncConnection';
import { createLocalCopyHistory } from './remoteSyncDocumentStatus';
import {
  createScoutingEntrySyncDocumentCandidate,
  shouldQueueScoutingEntryForConnection,
} from './scoutingEntryDocuments';
import { createScoutProfileSyncDocumentCandidate } from './scoutProfileDocuments';
import { getScoutProfileSyncPort } from './scoutProfileSyncPort';

/**
 * Find work saved before this device joined, so that joining shares it. Leave out records that
 * belong to another team space, wait for a rejoin review, or already match this space.
 */
export async function collectLocalWorkForJoin(
  connection: RemoteSyncConnection
): Promise<CanonicalDocumentQueueIntent[]> {
  const { datasetId, deviceId } = connection;
  const reserved = new Set(
    [
      ...(await canonicalDocumentQueue.list()).filter(item => item.datasetId !== datasetId),
      ...(loadRejoinRecoveryContext()?.queuedDocuments ?? []),
    ].map(item => createCanonicalDocumentKey(item.documentType, item.documentId))
  );
  const history = createLocalCopyHistory(datasetId);
  const isUnshared = async (document: Parameters<typeof history>[0]) => {
    if (reserved.has(createCanonicalDocumentKey(document.documentType, document.documentId)))
      return false;
    const { sharedElsewhere, alreadyShared } = await history(document);
    return !sharedElsewhere && !alreadyShared;
  };

  const intents: CanonicalDocumentQueueIntent[] = [];
  const entries = (await db.scoutingData.toArray()) as ScoutingEntryBase<
    Record<string, unknown>
  >[];
  for (const entry of entries) {
    if (isDemoRecord(entry)) continue;
    const document = validCandidate(() =>
      shouldQueueScoutingEntryForConnection(entry, connection.eventSyncScope)
        ? // The queue stores JSON, which drops undefined optional fields.
          (JSON.parse(
            JSON.stringify(createScoutingEntrySyncDocumentCandidate(entry))
          ) as ReturnType<typeof createScoutingEntrySyncDocumentCandidate>)
        : undefined
    );
    if (!document || !(await isUnshared(document))) continue;
    intents.push({
      datasetId,
      deviceId,
      documentId: document.documentId,
      documentType: 'match-scouting-entry',
      operation: 'upsert',
      document,
    });
  }

  for (const report of (await getPitReportSyncPort()?.loadAll()) ?? []) {
    if (isDemoRecord(report)) continue;
    const document = createValidPitReport(report);
    if (
      !document ||
      !eventSyncScopeIncludes(connection.eventSyncScope, report.eventKey) ||
      !(await isUnshared(document))
    )
      continue;
    intents.push({
      datasetId,
      deviceId,
      documentId: document.documentId,
      documentType: 'pit-scouting-entry',
      operation: 'upsert',
      document,
    });
  }

  for (const profile of await getScoutProfileSyncPort().loadAllProfiles()) {
    if (isDemoScout(profile.scout.name)) continue;
    const document = validCandidate(() => createScoutProfileSyncDocumentCandidate(profile));
    if (!document || !(await isUnshared(document))) continue;
    intents.push({
      datasetId,
      deviceId,
      documentId: document.documentId,
      documentType: 'scout-profile',
      operation: 'upsert',
      scoutName: document.payload.scout.name,
    });
  }
  return intents;
}

// One malformed record from an old import would stop every later upload. Keep it local.
function validCandidate<T extends Parameters<typeof assertCanonicalDocumentPayload>[0]>(
  create: () => T | undefined
): T | undefined {
  try {
    const document = create();
    if (document) assertCanonicalDocumentPayload(document);
    return document;
  } catch {
    return undefined;
  }
}
