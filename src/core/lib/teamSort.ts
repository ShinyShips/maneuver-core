import { findStat, pickListStats, statText } from '@/core/lib/pickListStats';
import type { TeamStats } from '@/core/types/team-stats';
import { getSortValue, isAscendingSort, sortOptions } from '@/game-template/pick-list-config';

export interface EventTeam {
  team: number;
  /** Missing if nobody has scouted it. */
  stats: TeamStats | undefined;
}

const TEAM_NUMBER = 'teamNumber';
/** The main scoring stat, so that the best teams come first. */
export const DEFAULT_SORT = pickListStats[0]?.key ?? TEAM_NUMBER;

export const isSort = (key: string | null): key is string =>
  sortOptions.some(({ value }) => value === key);

/** What the list of teams shows beside each number. Sorting by number still shows the main stat. */
export function shownStat(sortBy: string): {
  label: string;
  read: (stats: TeamStats | undefined) => string;
} {
  const key = sortBy === TEAM_NUMBER ? DEFAULT_SORT : sortBy;
  const stat = findStat(key);
  if (stat) return { label: stat.label, read: stats => statText(stats, stat) };
  const label = sortOptions.find(({ value }) => value === key)?.label ?? '';
  return { label, read: stats => (stats ? String(getSortValue(stats, key)) : '—') };
}

/** The best first. Teams nobody has seen play come after the others, and the ones to avoid last. */
export function sortTeams<T extends EventTeam>(
  teams: T[],
  sortBy: string,
  doNotPick: number[]
): T[] {
  const direction = isAscendingSort(sortBy) ? 1 : -1;
  const isAvoided = ({ team }: T) => Number(doNotPick.includes(team));
  const isUnseen = ({ stats }: T) => Number(!stats?.matchCount);
  return [...teams].sort((a, b) => {
    const avoided = isAvoided(a) - isAvoided(b);
    if (avoided || sortBy === TEAM_NUMBER) return avoided || a.team - b.team;
    return (
      isUnseen(a) - isUnseen(b) ||
      (a.stats && b.stats
        ? direction * (getSortValue(a.stats, sortBy) - getSortValue(b.stats, sortBy))
        : 0) ||
      a.team - b.team
    );
  });
}
