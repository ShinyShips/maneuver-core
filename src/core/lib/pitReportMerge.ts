import { mergeReportedAutos, readReportedAutos } from '../field-map/reportedAutos';
import type { PitScoutingEntryBase } from '@/core/types/pit-scouting';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function withoutMissing<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined)
  ) as Partial<T>;
}

function mergeGameData(older: unknown, newer: unknown): Record<string, unknown> {
  const merged = isRecord(older) ? { ...older } : {};
  if (!isRecord(newer)) return merged;
  for (const [key, value] of Object.entries(newer)) {
    if (value === undefined) continue;
    const previous = merged[key];
    merged[key] = isRecord(previous) && isRecord(value) ? mergeGameData(previous, value) : value;
  }
  return merged;
}

/** Reported autos have their own dates, because Match Strategy changes them one at a time. */
export function combineReportedAutos(
  older: unknown,
  newer: unknown
): { reportedAutos?: ReturnType<typeof mergeReportedAutos> } {
  const reportedAutos = mergeReportedAutos(readReportedAutos(older), readReportedAutos(newer));
  return Object.keys(reportedAutos).length ? { reportedAutos } : {};
}

/**
 * Whether anyone filled in the report. Match Strategy also makes one to keep a team's autos in, and
 * that doesn't mean someone visited the pit.
 */
export function isPitVisit(report: Omit<PitScoutingEntryBase, 'robotPhoto'>): boolean {
  const { id, teamNumber, eventKey, scoutName, timestamp, gameData, ...answers } = report;
  void [id, teamNumber, eventKey, scoutName, timestamp];
  const { reportedAutos, ...gameAnswers } = isRecord(gameData) ? gameData : {};
  if (reportedAutos === undefined) return true;
  return [...Object.values(answers), ...Object.values(gameAnswers)].some(
    answer => answer !== undefined && answer !== ''
  );
}

/**
 * Combines two reports about the same team at the same event. The newer one wins, and the older
 * one fills in anything it is missing. `incoming` wins a tie. The result keeps the identity of
 * `existing`.
 *
 * A report that only holds autos counts as the oldest, whatever its date. Otherwise the first real
 * report would take over that date, and a later correction would look older.
 */
export function mergePitReports<T extends Omit<PitScoutingEntryBase, 'robotPhoto'>>(
  existing: T,
  incoming: T
): T {
  const isIncomingOlder =
    isPitVisit(existing) === isPitVisit(incoming)
      ? incoming.timestamp < existing.timestamp
      : isPitVisit(existing);
  const [older, newer] = isIncomingOlder ? [incoming, existing] : [existing, incoming];
  const merged = {
    ...older,
    ...withoutMissing(newer),
    id: existing.id,
    eventKey: existing.eventKey,
    gameData: {
      ...mergeGameData(older.gameData, newer.gameData),
      ...combineReportedAutos(older.gameData, newer.gameData),
    },
  } as T & Partial<PitScoutingEntryBase>;

  // A photo and its ids describe each other, so they always come from the same report.
  const newerPhoto = newer as Partial<PitScoutingEntryBase>;
  const source = (
    newerPhoto.robotPhoto || newerPhoto.robotPhotoId || newerPhoto.pendingPhotoId ? newer : older
  ) as Partial<PitScoutingEntryBase>;
  for (const key of ['robotPhoto', 'robotPhotoId', 'pendingPhotoId'] as const) {
    if (source[key] === undefined) delete merged[key];
    else merged[key] = source[key];
  }
  return merged;
}
