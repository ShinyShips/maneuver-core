import { mergePitReports } from '../lib/pitReportMerge';
import type { PitScoutingEntryBase } from '@/core/types/pit-scouting';
import { createCanonicalDocumentIdentity } from './canonicalDocumentIdentity';
import { stableJsonStringify } from './portableDatasetRestorePlan';
import type { CanonicalSyncDocument } from './types';

/** What the team shares. The photo itself is a separate record, named by `robotPhotoId`. */
export type PitReportPayload = Omit<PitScoutingEntryBase, 'robotPhoto' | 'pendingPhotoId'>;

export type PitReportDocumentCandidate = Omit<
  CanonicalSyncDocument<PitReportPayload>,
  'datasetId' | 'revision' | 'updatedAt' | 'updatedByDeviceId'
>;

export function getPitReportDocumentId(
  report: Pick<PitScoutingEntryBase, 'teamNumber' | 'eventKey'>
): string {
  return createCanonicalDocumentIdentity({ documentType: 'pit-scouting-entry', payload: report })
    .documentId;
}

export function createPitReportDocumentCandidate(
  report: PitScoutingEntryBase
): PitReportDocumentCandidate {
  const identity = createCanonicalDocumentIdentity({
    documentType: 'pit-scouting-entry',
    payload: report,
  });
  const { robotPhoto, robotPhotoId, pendingPhotoId, ...fields } = report;
  void robotPhoto;
  // The queue and the backend store JSON, which drops undefined optional fields.
  const payload = JSON.parse(
    JSON.stringify({
      ...fields,
      // Each device made up its own local id. The shared one is the same everywhere.
      id: identity.documentId,
      eventKey: identity.scopeKey,
      robotPhotoId: pendingPhotoId ?? robotPhotoId,
    })
  ) as PitReportPayload;
  return { ...identity, tombstone: false, payload };
}

export function pitReportPayloadsEqual(left: PitReportPayload, right: PitReportPayload): boolean {
  return stableJsonStringify(left) === stableJsonStringify(right);
}

export function mergePitReportPayloads(
  existing: PitReportPayload,
  incoming: PitReportPayload
): PitReportPayload {
  return mergePitReports(existing, incoming);
}

/** Updates this device's report from the team's copy. Never drops a photo saved on the device. */
export function toLocalPitReport(
  current: PitScoutingEntryBase | undefined,
  payload: PitReportPayload
): PitScoutingEntryBase {
  const { robotPhotoId: teamPhotoId, ...fields } = payload;
  const report: PitScoutingEntryBase = {
    ...fields,
    id: current?.id ?? payload.id,
    eventKey: current?.eventKey ?? payload.eventKey,
  };
  const hasTeamPhoto = !!current?.robotPhoto && current.robotPhotoId === teamPhotoId;
  const hasNewerOwnPhoto =
    !!current?.robotPhoto &&
    !current.robotPhotoId &&
    !current.pendingPhotoId &&
    current.timestamp >= payload.timestamp;

  if (current?.robotPhoto) report.robotPhoto = current.robotPhoto;
  if (current?.robotPhotoId) report.robotPhotoId = current.robotPhotoId;
  if (!teamPhotoId) {
    if (current?.pendingPhotoId) report.pendingPhotoId = current.pendingPhotoId;
  } else if (!hasTeamPhoto && !hasNewerOwnPhoto) {
    report.pendingPhotoId = teamPhotoId;
  }
  return report;
}
