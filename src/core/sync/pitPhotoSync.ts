import type { PitScoutingEntryBase } from '@/core/types/pit-scouting';
import { enqueuePitReportUpsert } from './canonicalDocumentQueue';
import { eventSyncScopeIncludes } from './eventSyncScopeModel';
import { getPitReportDocumentId } from './pitReportDocuments';
import { getPitReportSyncPort, type PitReportSyncPort } from './pitReportSyncPort';
import { isPitPhotoShared, markPitPhotoShared } from './pitPhotoStatus';
import { createScoutRemoteSyncClientForConnection } from './remoteSyncClientFactory';
import { loadRemoteSyncConnection, type RemoteSyncConnection } from './remoteSyncConnection';
import { loadAppliedRevision } from './remoteSyncDocumentStatus';
import type { JoinedDatasetClient } from './types';

type PreparePhoto = (photo: string) => Promise<string>;

/** Photos a team space doesn't have. Not asked for again until the app restarts. */
const missingPhotos = new Set<string>();
let inFlight: Promise<void> | undefined;

/**
 * Sends and receives robot photos. This runs after a sync, one photo at a time, so photos never
 * hold up reports. A report names its photo only once the team has it.
 */
export function syncPitPhotos(
  clientOverride?: JoinedDatasetClient,
  preparePhoto: PreparePhoto = prepareWithBrowser
): Promise<void> {
  inFlight ??= runPhotoSync(clientOverride, preparePhoto).finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}

async function runPhotoSync(
  clientOverride: JoinedDatasetClient | undefined,
  preparePhoto: PreparePhoto
): Promise<void> {
  const connection = loadRemoteSyncConnection();
  const port = getPitReportSyncPort();
  if (!connection || !port) return;
  const client = clientOverride ?? createScoutRemoteSyncClientForConnection(connection);

  for (const { eventKey, teamNumber } of await port.loadAll()) {
    if (!eventKey || !eventSyncScopeIncludes(connection.eventSyncScope, eventKey)) continue;
    if (!isStillConnected(connection)) return;
    const documentId = toDocumentId({ eventKey, teamNumber });
    // Only reports this team space has. Others may belong to another space or be waiting for review.
    if (
      !documentId ||
      loadAppliedRevision(connection, { documentType: 'pit-scouting-entry', documentId }) === undefined
    )
      continue;
    // Read it again, because earlier photos can take a while.
    const report = await port.load(documentId);
    if (!report) continue;
    if (report.pendingPhotoId) await downloadPhoto(client, port, connection, documentId, report);
    else if (!isPitPhotoShared(connection.datasetId, report))
      await uploadPhoto(client, port, connection, documentId, report, preparePhoto);
  }
}

async function downloadPhoto(
  client: JoinedDatasetClient,
  port: PitReportSyncPort,
  { datasetId, deviceId }: RemoteSyncConnection,
  documentId: string,
  { pendingPhotoId: photoId }: PitScoutingEntryBase
): Promise<void> {
  const missingKey = `${datasetId}:${photoId}`;
  if (!client.downloadPitPhoto || !photoId || missingPhotos.has(missingKey)) return;
  const data = await client.downloadPitPhoto({ datasetId, deviceId, photoId });
  if (!data || (await createPhotoId(data)) !== photoId) {
    missingPhotos.add(missingKey);
    return;
  }
  await port.update(documentId, current => {
    if (current?.pendingPhotoId !== photoId) return undefined;
    const report = { ...current, robotPhoto: data, robotPhotoId: photoId };
    delete report.pendingPhotoId;
    return report;
  });
  markPitPhotoShared(datasetId, photoId);
}

async function uploadPhoto(
  client: JoinedDatasetClient,
  port: PitReportSyncPort,
  { datasetId, deviceId }: RemoteSyncConnection,
  documentId: string,
  report: PitScoutingEntryBase,
  preparePhoto: PreparePhoto
): Promise<void> {
  if (!client.uploadPitPhoto || !report.robotPhoto) return;
  let data: string;
  try {
    data = await preparePhoto(report.robotPhoto);
  } catch (error) {
    // One unreadable photo must not stop the others.
    console.warn(`The robot photo for ${documentId} cannot be shared:`, error);
    return;
  }
  const photoId = await createPhotoId(data);
  await client.uploadPitPhoto({
    datasetId,
    deviceId,
    photoId,
    scopeKey: report.eventKey.trim().toLowerCase(),
    teamNumber: report.teamNumber,
    data,
  });
  markPitPhotoShared(datasetId, photoId);
  if (report.robotPhotoId === photoId) return;

  let updated: PitScoutingEntryBase | undefined;
  await port.update(documentId, current => {
    // The scout may have taken another photo in the meantime. The next run sends that one.
    if (!current || current.robotPhoto !== report.robotPhoto || current.pendingPhotoId) return;
    updated = { ...current, robotPhotoId: photoId };
    return updated;
  });
  if (updated) await enqueuePitReportUpsert(updated, { isEdit: true });
}

async function createPhotoId(data: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function isStillConnected({ datasetId, deviceId }: RemoteSyncConnection): boolean {
  const current = loadRemoteSyncConnection();
  return current?.datasetId === datasetId && current.deviceId === deviceId;
}

function toDocumentId(report: Pick<PitScoutingEntryBase, 'eventKey' | 'teamNumber'>) {
  try {
    return getPitReportDocumentId(report);
  } catch {
    return undefined; // Not a usable team or event, so it never syncs.
  }
}

async function prepareWithBrowser(photo: string): Promise<string> {
  const { prepareSharedPhoto } = await import('@/core/lib/robotPhoto');
  return prepareSharedPhoto(photo);
}
