import type { PitScoutingEntryBase } from '@/core/types/pit-scouting';

const SHARED_PHOTOS_PREFIX = 'maneuver.remoteSync.sharedPhotos.';

/** Ids of the photos this device knows the team already has. */
function loadSharedPhotoIds(datasetId: string): Set<string> {
  try {
    const saved: unknown = JSON.parse(
      window.localStorage.getItem(SHARED_PHOTOS_PREFIX + datasetId) ?? '[]'
    );
    return new Set(Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function markPitPhotoShared(datasetId: string, photoId: string): void {
  const ids = loadSharedPhotoIds(datasetId).add(photoId);
  window.localStorage.setItem(SHARED_PHOTOS_PREFIX + datasetId, JSON.stringify([...ids]));
}

/** True if there is nothing to upload: no photo, a photo the team has, or one about to be replaced. */
export function isPitPhotoShared(datasetId: string, report: PitScoutingEntryBase): boolean {
  if (!report.robotPhoto || report.pendingPhotoId) return true;
  return !!report.robotPhotoId && loadSharedPhotoIds(datasetId).has(report.robotPhotoId);
}
