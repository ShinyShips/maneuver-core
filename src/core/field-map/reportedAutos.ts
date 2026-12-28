import { positionedActions } from './savedPath';
import type { PathWaypoint } from './types';

/** An auto a team says it can run. Saved in its pit report as `gameData.reportedAutos`, by id. */
export interface ReportedAuto {
  id: string;
  name: string;
  /** Seen from Blue's side, starting with where the robot starts. */
  actions: PathWaypoint[];
  /** The newest version of an auto wins, whichever pit report it is in. */
  updatedAt: number;
  /** Kept as a marker, so that an older copy on another device can't bring the auto back. */
  deleted?: boolean;
}
export type ReportedAutos = Record<string, ReportedAuto>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The autos in a pit report's `gameData`, with the markers of deleted ones. */
export function readReportedAutos(gameData: unknown): ReportedAutos {
  const saved = isRecord(gameData) ? gameData.reportedAutos : undefined;
  if (!isRecord(saved)) return {};
  return Object.fromEntries(
    Object.entries(saved).flatMap(([id, auto]) =>
      isRecord(auto) && typeof auto.updatedAt === 'number'
        ? [[id, { ...auto, id, actions: positionedActions(auto.actions) } as ReportedAuto]]
        : []
    )
  );
}

/** Combines the autos of two reports. `second` wins a tie. */
export function mergeReportedAutos(first: ReportedAutos, second: ReportedAutos): ReportedAutos {
  const merged = { ...first };
  for (const [id, auto] of Object.entries(second)) {
    const existing = merged[id];
    if (!existing || auto.updatedAt >= existing.updatedAt) merged[id] = auto;
  }
  return merged;
}

/**
 * Adds, changes, deletes or restores one auto on this device. The change always counts as newer than
 * what it replaces, even if that came from a device whose clock is ahead.
 */
export const withReportedAuto = (
  gameData: Record<string, unknown>,
  auto: ReportedAuto
): Record<string, unknown> => {
  const autos = readReportedAutos(gameData);
  const updatedAt = Math.max(auto.updatedAt, (autos[auto.id]?.updatedAt ?? 0) + 1);
  return { ...gameData, reportedAutos: { ...autos, [auto.id]: { ...auto, updatedAt } } };
};

/** What is left of an auto after it is deleted. */
export const deletedAuto = ({ id, name }: ReportedAuto): ReportedAuto => ({
  id,
  name,
  actions: [],
  updatedAt: Date.now(),
  deleted: true,
});

export const listReportedAutos = (autos: ReportedAutos): ReportedAuto[] =>
  Object.values(autos).filter(({ deleted }) => !deleted);
