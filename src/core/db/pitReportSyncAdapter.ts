import type { PitReportSyncPort } from '@/core/sync/pitReportSyncPort';
import {
  loadAllPitScoutingEntries,
  loadPitReport,
  removePitReports,
  subscribePitReportChanges,
  takeHeldPitPhoto,
  updatePitReport,
} from './database';

export function createPitReportSyncAdapter(): PitReportSyncPort {
  return {
    loadAll: loadAllPitScoutingEntries,
    load: loadPitReport,
    update: updatePitReport,
    remove: removePitReports,
    takeHeldPhoto: takeHeldPitPhoto,
    subscribeLocalChanges: subscribePitReportChanges,
  };
}
