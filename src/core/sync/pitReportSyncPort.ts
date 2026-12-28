import type { PitScoutingEntryBase } from '@/core/types/pit-scouting';
import { enqueuePitReportUpsert, discardQueuedPitReport } from './canonicalDocumentQueue';
import type { Rescout } from './remoteSyncDocumentStatus';

export type PitReportLocalChange =
  | {
      operation: 'upsert';
      report: PitScoutingEntryBase;
      /** True if the scout edited the saved report. False if a separate report was added to it. */
      isEdit: boolean;
      rescout?: Rescout;
    }
  | { operation: 'delete'; documentId: string };

export interface RemovePitReportOptions {
  /** Keep the photos aside, for reports that may come back after a review. */
  holdPhotos?: boolean;
  /** Runs once the reports are gone, before anything else can be saved in their place. */
  afterRemove?: () => Promise<void>;
}

/** How Remote sync reads and writes the pit reports on this device. */
export interface PitReportSyncPort {
  loadAll(): Promise<PitScoutingEntryBase[]>;
  load(documentId: string): Promise<PitScoutingEntryBase | undefined>;
  /**
   * Reads and writes one report in a single step, without queueing it again. Return undefined to
   * leave it alone, or null to delete it. Returns the saved report.
   */
  update(
    documentId: string,
    change: (
      current: PitScoutingEntryBase | undefined
    ) => PitScoutingEntryBase | null | undefined
  ): Promise<PitScoutingEntryBase | undefined>;
  /** Removes reports after `save` has stored them. If it throws, nothing is removed. */
  remove(
    documentIds: readonly string[],
    save: (reports: PitScoutingEntryBase[]) => void,
    options?: RemovePitReportOptions
  ): Promise<void>;
  /** Returns a photo kept by `remove`, if the report that came back is the one it belonged to. */
  takeHeldPhoto(documentId: string, timestamp: number): Promise<string | undefined>;
  /** Saving a report waits for the listener. */
  subscribeLocalChanges(
    listener: (change: PitReportLocalChange) => void | Promise<void>
  ): () => void;
}

let configuredPort: PitReportSyncPort | undefined;
let unsubscribeLocalChanges: (() => void) | undefined;

export function configurePitReportSyncPort(port: PitReportSyncPort): () => void {
  unsubscribeLocalChanges?.();
  configuredPort = port;
  unsubscribeLocalChanges = port.subscribeLocalChanges(change =>
    change.operation === 'delete'
      ? discardQueuedPitReport(change.documentId)
      : enqueuePitReportUpsert(change.report, change)
  );

  return () => {
    if (configuredPort !== port) return;
    unsubscribeLocalChanges?.();
    unsubscribeLocalChanges = undefined;
    configuredPort = undefined;
  };
}

/** Undefined in tools and tests that don't use pit reports. */
export function getPitReportSyncPort(): PitReportSyncPort | undefined {
  return configuredPort;
}
