import type { DefenseRecord } from '@/core/types/pick-list-config';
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

const RESULTS = ['very', 'somewhat', 'not'] as const;

/** Such as "2 times, very effective" or "3 times (2 very, 1 not effective)". */
export function describeDefense(record: DefenseRecord): string {
  const times = record.times === 1 ? 'once' : `${record.times} times`;
  const results = RESULTS.filter(key => record[key] > 0);
  const [only] = results;
  if (!only) return times;
  if (record[only] === record.times) return `${times}, ${only} effective`;
  return `${times} (${results.map(key => `${record[key]} ${key}`).join(', ')} effective)`;
}

/** Everyone who has defended this team. The ones it worked for most often come first. */
export const defendersOf = (records: DefenseRecord[], target: number): DefenseRecord[] =>
  records
    .filter(record => record.target === target)
    .sort(
      (a, b) =>
        b.very - a.very || b.somewhat - a.somewhat || a.not - b.not || a.defender - b.defender
    );

/** Everyone this team has defended, the most often first. It isn't a score. */
export const defendedBy = (records: DefenseRecord[], defender: number): DefenseRecord[] =>
  records
    .filter(record => record.defender === defender)
    .sort((a, b) => b.times - a.times || a.target - b.target);
