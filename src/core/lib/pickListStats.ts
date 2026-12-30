import type { TeamStats } from '@/core/types/team-stats';
import { getSortValue, pickListConfig } from '@/game-template/pick-list-config';
import { strategyConfig } from '@/game-template/strategy-config';

export interface PickListStat {
  key: string;
  label: string;
  isPercentage: boolean;
  lowerIsBetter: boolean;
}

/** Any of the season's stats, by its key in the strategy columns. */
export function findStat(key: string): PickListStat | undefined {
  const column = strategyConfig.columns.find(candidate => candidate.key === key);
  if (!column) return undefined;
  const { label, percentage = false, lowerIsBetter = false } = column;
  return { key, label, isPercentage: percentage, lowerIsBetter };
}

/** The stats the season chose for Pick Lists. The main scoring stat comes first. */
export const pickListStats: PickListStat[] = pickListConfig.stats.flatMap(
  key => findStat(key) ?? []
);

const hasPlayed = (team: TeamStats | undefined): team is TeamStats => (team?.matchCount ?? 0) > 0;

/** Null for a team without matches, whose stats would all look like 0. */
export const statValue = (team: TeamStats | undefined, stat: PickListStat): number | null =>
  hasPlayed(team) ? getSortValue(team, stat.key) : null;

export function statText(team: TeamStats | undefined, stat: PickListStat): string {
  const value = statValue(team, stat);
  if (value === null) return '—';
  const text = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return stat.isPercentage ? `${text}%` : text;
}

/** For sorting, best first. Teams without matches come last. */
export const byStat =
  (stat: PickListStat) =>
  (a: TeamStats, b: TeamStats): number => {
    const [first, second] = [statValue(a, stat), statValue(b, stat)];
    if (first === null || second === null)
      return Number(first === null) - Number(second === null) || a.teamNumber - b.teamNumber;
    return (stat.lowerIsBetter ? first - second : second - first) || a.teamNumber - b.teamNumber;
  };
