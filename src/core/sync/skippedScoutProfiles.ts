const STORAGE_KEY = 'maneuver.remoteSync.skippedScoutProfiles';

/** IDs of broken scout profiles this device left out so everything else could sync. */
export function loadSkippedScoutProfiles(datasetId: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}');
    const ids = (saved as Record<string, unknown> | null)?.[datasetId];
    return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function saveSkippedScoutProfiles(datasetId: string, documentIds: string[]): void {
  if (typeof window === 'undefined') return;
  if (JSON.stringify(loadSkippedScoutProfiles(datasetId)) === JSON.stringify(documentIds)) return;
  // A device has one connection, so notices from an earlier space can go.
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ [datasetId]: documentIds }));
  window.dispatchEvent(new CustomEvent('remoteSyncQueueChanged'));
}
