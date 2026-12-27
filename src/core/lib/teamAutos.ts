import { toField, toScreen, type FieldView, type Point } from '@/core/field-map/coordinates';
import { positionAt, toSegments, totalLength } from '@/core/field-map/replay';
import {
  listReportedAutos,
  mergeReportedAutos,
  readReportedAutos,
} from '@/core/field-map/reportedAutos';
import { positionedActions } from '@/core/field-map/savedPath';
import type { FieldMapConfig, PathWaypoint } from '@/core/field-map/types';
import type { PitScoutingEntryBase } from '@/core/types/pit-scouting';
import type { ScoutingEntryBase } from '@/types/scouting-entry';
import { allianceOf, type AutoEnds, type AutoPick } from './matchPlan';

/** An auto a team ran in a match, or said it can run. */
export interface TeamAuto extends AutoPick {
  name: string;
  eventKey: string;
  /** When it was run, or last changed. */
  timestamp: number;
  /** A key into the season's start points. */
  startPosition: number | null;
  actions: PathWaypoint[];
}

const matchName = (matchKey: string, matchNumber: number): string => {
  const qual = /^(?:.*_)?qm(\d+)$/i.exec(matchKey);
  return qual || !matchKey ? `Match ${qual?.[1] ?? matchNumber}` : matchKey.toUpperCase();
};

const startOf = (actions: PathWaypoint[]): number | null =>
  actions.find(({ type }) => type === 'start')?.startPosition ?? null;

/** Every auto this device knows about, newest first. */
export function collectTeamAutos(
  entries: ScoutingEntryBase<Record<string, unknown>>[],
  pitReports: PitScoutingEntryBase[]
): TeamAuto[] {
  const scouted = entries.flatMap((entry): TeamAuto[] => {
    if (entry.noShow) return [];
    const auto = entry.gameData?.auto as Record<string, unknown> | undefined;
    const actions = positionedActions(auto?.autoPath);
    if (!actions.length) return [];
    return [
      {
        source: 'scouted',
        id: entry.id,
        team: entry.teamNumber,
        name: matchName(entry.matchKey ?? '', entry.matchNumber),
        eventKey: entry.eventKey,
        timestamp: entry.timestamp,
        startPosition: startOf(actions),
        actions,
      },
    ];
  });

  // A team's autos can be in its reports from more than one event. The newest version counts.
  const byTeam = new Map<number, PitScoutingEntryBase[]>();
  for (const report of pitReports)
    byTeam.set(report.teamNumber, [...(byTeam.get(report.teamNumber) ?? []), report]);
  const reported = [...byTeam].flatMap(([team, reports]) => {
    const autos = reports.reduce(
      (merged, { gameData }) => mergeReportedAutos(merged, readReportedAutos(gameData)),
      {}
    );
    return listReportedAutos(autos).map(
      ({ id, name, actions, updatedAt }): TeamAuto => ({
        source: 'reported',
        id,
        team,
        name,
        // Changes go back to the report that has this version.
        eventKey:
          reports.find(({ gameData }) => readReportedAutos(gameData)[id]?.updatedAt === updatedAt)
            ?.eventKey ?? '',
        timestamp: updatedAt,
        startPosition: startOf(actions),
        actions,
      })
    );
  });
  return [...scouted, ...reported].sort((a, b) => b.timestamp - a.timestamp);
}

/** Saved autos are seen from Blue's side. This shows them where the slot's alliance runs them. */
const runBy = (slot: number, symmetry: FieldMapConfig['symmetry']): FieldView => ({
  alliance: allianceOf(slot),
  symmetry,
});

export const autoEnds = (
  { actions }: Pick<TeamAuto, 'actions'>,
  slot: number,
  symmetry: FieldMapConfig['symmetry']
): AutoEnds | null => {
  const start = positionAt(actions, 0);
  const end = positionAt(actions, 1);
  if (!start || !end) return null;
  return {
    start: toScreen(start, runBy(slot, symmetry)),
    end: toScreen(end, runBy(slot, symmetry)),
  };
};

export const autoLength = ({ actions }: Pick<TeamAuto, 'actions'>): number =>
  totalLength(toSegments(actions));

/** Groups autos by where they start. The start nearest to the robot comes first. */
export function groupByStart(
  autos: TeamAuto[],
  { startPoints, symmetry }: Pick<FieldMapConfig, 'startPoints' | 'symmetry'>,
  slot: number,
  robot: Point
): { label: string; autos: TeamAuto[] }[] {
  const spot = toField(robot, runBy(slot, symmetry));
  const groups = [...startPoints]
    .sort((a, b) => Math.hypot(a.x - spot.x, a.y - spot.y) - Math.hypot(b.x - spot.x, b.y - spot.y))
    .map(({ label, position }) => ({
      label,
      autos: autos.filter(({ startPosition }) => startPosition === position),
    }));
  const known = new Set(startPoints.map(({ position }) => position));
  const others = autos.filter(
    ({ startPosition }) => startPosition === null || !known.has(startPosition)
  );
  return [...groups, { label: 'Other starts', autos: others }].filter(group => group.autos.length);
}

/** What the robot does, such as "2 × Score, Collect". */
export function describeAuto(actions: PathWaypoint[], config: Pick<FieldMapConfig, 'actions'>) {
  const counts = new Map<string, number>();
  for (const { type } of actions) {
    if (type === 'start') continue;
    const label = config.actions[type]?.label ?? type;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return (
    [...counts].map(([label, count]) => (count > 1 ? `${count} × ${label}` : label)).join(', ') ||
    'No actions'
  );
}
