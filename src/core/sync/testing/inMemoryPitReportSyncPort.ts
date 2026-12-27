import type { PitScoutingEntryBase } from '@/core/types/pit-scouting';
import { mergePitReports } from '@/core/lib/pitReportMerge';
import { getPitReportDocumentId } from '../pitReportDocuments';
import type {
  PitReportLocalChange,
  PitReportSyncPort,
  RemovePitReportOptions,
} from '../pitReportSyncPort';

export class InMemoryPitReportSyncPort implements PitReportSyncPort {
  private readonly reports = new Map<string, PitScoutingEntryBase>();
  private readonly heldPhotos = new Map<string, { timestamp: number; robotPhoto: string }>();
  private readonly listeners = new Set<(change: PitReportLocalChange) => void | Promise<void>>();

  async loadAll() {
    return structuredClone([...this.reports.values()]);
  }

  async load(documentId: string) {
    return structuredClone(this.reports.get(documentId));
  }

  async update(
    documentId: string,
    change: (current: PitScoutingEntryBase | undefined) => PitScoutingEntryBase | null | undefined
  ) {
    const next = change(structuredClone(this.reports.get(documentId)));
    if (next === null) this.reports.delete(documentId);
    else if (next) this.reports.set(documentId, structuredClone(next));
    return this.load(documentId);
  }

  async remove(
    documentIds: readonly string[],
    save: (reports: PitScoutingEntryBase[]) => void,
    { holdPhotos = false, afterRemove }: RemovePitReportOptions = {}
  ) {
    const found = documentIds.flatMap(id => {
      const report = this.reports.get(id);
      return report ? [[id, report] as const] : [];
    });
    save(structuredClone(found.map(([, report]) => report)));
    for (const [id, { robotPhoto, timestamp }] of found) {
      if (holdPhotos && robotPhoto) this.heldPhotos.set(id, { robotPhoto, timestamp });
      this.reports.delete(id);
    }
    await afterRemove?.();
  }

  async takeHeldPhoto(documentId: string, timestamp: number) {
    const held = this.heldPhotos.get(documentId);
    if (held?.timestamp !== timestamp) return undefined;
    this.heldPhotos.delete(documentId);
    return held.robotPhoto;
  }

  subscribeLocalChanges(listener: (change: PitReportLocalChange) => void | Promise<void>) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** What saving the pit form does. */
  async saveLocal(
    report: PitScoutingEntryBase,
    { isEdit = false, rescout }: Pick<Partial<Extract<PitReportLocalChange, { operation: 'upsert' }>>, 'isEdit' | 'rescout'> = {}
  ) {
    const documentId = getPitReportDocumentId(report);
    const current = this.reports.get(documentId);
    const saved = isEdit || !current ? report : mergePitReports(current, report);
    this.reports.set(documentId, structuredClone(saved));
    for (const listener of this.listeners)
      await listener({ operation: 'upsert', report: structuredClone(saved), isEdit, rescout });
  }
}

export function createInMemoryPitReportSyncPort() {
  return new InMemoryPitReportSyncPort();
}
