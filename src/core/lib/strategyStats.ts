import {
  STAT_PHASES,
  STAT_SOURCES,
  type MatchStrategyConfig,
  type StatPhase,
  type StatSource,
} from '@/core/types/match-strategy';
import { formatStatValue, getStatValue } from '@/game-template/match-strategy-config';

/** One team's numbers from one stat source, ready to show. */
export interface TeamNumbers {
  /** Points. A phase the source can't split is missing. */
  totals: Partial<Record<StatPhase, number>>;
  stats: Record<StatPhase, { label: string; value: string }[]>;
}

/** Picks the numbers the season wants to show from what a source knows about a team. */
export function readTeamNumbers(
  config: MatchStrategyConfig,
  source: StatSource,
  data: unknown
): TeamNumbers | null {
  const sourceConfig = config.sources[source];
  if (!sourceConfig || !data) return null;

  const totals: TeamNumbers['totals'] = {};
  const stats = {} as TeamNumbers['stats'];
  for (const phase of STAT_PHASES) {
    const key = sourceConfig.totals[phase];
    const total = key === undefined ? undefined : getStatValue(data, key);
    if (total !== undefined) totals[phase] = total;

    const phaseConfig = config.phases.find(({ id }) => id === phase);
    const chosen =
      sourceConfig.stats?.[phase] ?? (source === 'scouted' ? phaseConfig?.stats : undefined);
    stats[phase] = chosen
      ? chosen.map(stat => ({
          label: stat.label,
          value: formatStatValue(getStatValue(data, stat.key), stat.format, stat.decimals),
        }))
      : total === undefined
        ? []
        : [{ label: STAT_SOURCES[source], value: formatStatValue(total) }];
  }
  return { totals, stats };
}

/** The points of the teams that have any, and how many teams that is. */
export function addUp(
  teams: (TeamNumbers | null)[],
  phase: StatPhase
): { points: number | null; count: number } {
  const known = teams.map(team => team?.totals[phase]).filter(value => value !== undefined);
  return {
    points: known.length ? known.reduce((sum, value) => sum + value, 0) : null,
    count: known.length,
  };
}

export const formatPoints = (points: number | null | undefined): string =>
  points === null || points === undefined ? '–' : points.toFixed(1);
