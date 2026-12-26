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

/**
 * Combines two reports about the same team at the same event. The newer one wins, and the older
 * one fills in anything it is missing. `incoming` wins a tie. The result keeps the identity of
 * `existing`.
 */
export function mergePitReports<T extends Omit<PitScoutingEntryBase, 'robotPhoto'>>(
  existing: T,
  incoming: T
): T {
  const [older, newer] =
    incoming.timestamp < existing.timestamp ? [incoming, existing] : [existing, incoming];
  const merged = {
    ...older,
    ...withoutMissing(newer),
    id: existing.id,
    eventKey: existing.eventKey,
    gameData: mergeGameData(older.gameData, newer.gameData),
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
