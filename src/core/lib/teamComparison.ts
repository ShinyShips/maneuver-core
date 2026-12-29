import type { Need } from '@/core/lib/allianceBoard';
import { defendedBy, describeDefense, type DefenseRecord } from '@/core/lib/defense';
import { findStat, statText, statValue, type PickListStat } from '@/core/lib/pickListStats';
import type { PickListRole } from '@/core/types/pick-list-config';
import type { TeamStats } from '@/core/types/team-stats';

export interface LookedUpTeam {
  team: number;
  stats: TeamStats | undefined;
  note: string | undefined;
  /** Such as "Qual 14: stayed on 3011 the whole match". The latest comes first. */
  comments: string[];
}

export interface ComparisonCell {
  lines: string[];
  /** Null if there is nothing to compare: one team, a tie, or words. */
  isBest: boolean | null;
}

export interface ComparisonRow {
  key: string;
  label: string;
  /** One for each team. */
  cells: ComparisonCell[];
}

export interface Season {
  stats: PickListStat[];
  roles: PickListRole[];
  /** Null if nobody recorded any defense. */
  defense: DefenseRecord[] | null;
}

const NOTHING = '—';

/** What Look up says about each team, starting with what the need is about. */
export function compareTeams(
  teams: LookedUpTeam[],
  need: Need,
  { stats, roles, defense }: Season
): ComparisonRow[] {
  const numbers = (
    key: string,
    label: string,
    lowerIsBetter: boolean,
    read: (stats: TeamStats | undefined) => { value: number | null; text: string }
  ): ComparisonRow => {
    const cells = teams.map(({ stats: own }) => read(own));
    const values = cells.flatMap(({ value }) => (value === null ? [] : [value]));
    const best = lowerIsBetter ? Math.min(...values) : Math.max(...values);
    const isClose = new Set(values).size < 2;
    return {
      key,
      label,
      cells: cells.map(({ value, text }) => ({
        lines: [text],
        isBest: isClose ? null : value === best,
      })),
    };
  };
  const words = (
    key: string,
    label: string,
    read: (team: LookedUpTeam) => string[]
  ): ComparisonRow => ({
    key,
    label,
    cells: teams.map(team => {
      const lines = read(team);
      return { lines: lines.length > 0 ? lines : [NOTHING], isBest: null };
    }),
  });
  const statRow = (stat: PickListStat) =>
    numbers(stat.key, stat.label, stat.lowerIsBetter, own => ({
      value: statValue(own, stat),
      text: statText(own, stat),
    }));
  const countRow = (key: string, label: string, read: (stats: TeamStats) => number) =>
    numbers(key, label, true, own => {
      const value = own ? read(own) : null;
      return { value, text: String(value ?? NOTHING) };
    });

  const defended =
    defense &&
    words('defense', 'Has defended', ({ team }) =>
      defendedBy(defense, team).map(record => `${record.target}: ${describeDefense(record)}`)
    );
  const wanted = roles.find(({ key }) => key === need.list?.role)?.first;
  const mainStat = need.stat ?? (wanted === undefined ? undefined : findStat(wanted));
  const isAboutDefense = wanted === 'defense';

  return [
    isAboutDefense && defended,
    mainStat && statRow(mainStat),
    countRow('breakdowns', 'Breakdowns', own => own.brokeDownCount ?? 0),
    countRow('noShows', 'No-shows', own => own.noShowCount ?? 0),
    teams.some(({ note }) => note) && words('note', 'Note', ({ note }) => (note ? [note] : [])),
    teams.some(({ comments }) => comments.length > 0) &&
      words('comments', 'Scout comments', ({ comments }) => comments),
    ...stats.filter(({ key }) => key !== mainStat?.key).map(statRow),
    !isAboutDefense && defended,
    words('matches', 'Matches scouted', ({ stats: own }) => [String(own?.matchCount ?? 0)]),
  ].filter(row => row !== false && row !== null && row !== undefined);
}
