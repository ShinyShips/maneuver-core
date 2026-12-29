import {
  canTakeNextSpot,
  findTeam,
  nextSpot,
  picksBefore,
  type AllianceSelection,
  type Spot,
} from '@/core/lib/allianceSelection';
import { byStat, type PickListStat } from '@/core/lib/pickListStats';
import type { PickList, PickListRecord } from '@/core/lib/pickListStorage';
import type { TeamStats } from '@/core/types/team-stats';

export const PICK_NAMES = ['Captain', 'Pick 1', 'Pick 2', 'Pick 3'] as const;

const ENDINGS: Partial<Record<Intl.LDMLPluralRule, string>> = { one: 'st', two: 'nd', few: 'rd' };
const ordinals = new Intl.PluralRules('en', { type: 'ordinal' });
/** Such as "3rd". */
export const ordinal = (value: number) => `${value}${ENDINGS[ordinals.select(value)] ?? 'th'}`;

export const count = (value: number, one: string) => `${value} ${one}${value === 1 ? '' : 's'}`;

/** What the user says the alliance is missing. The order of the available teams follows it. */
export interface Need {
  /** A list's id, a stat's key, or 'reliable'. */
  key: string;
  /** In "Need: Defense". */
  name: string;
  /** In the menu. */
  label: string;
  list?: PickList;
  stat?: PickListStat;
}

const RELIABLE: Need = {
  key: 'reliable',
  name: 'Reliable',
  label: 'Reliable, fewest breakdowns',
};

/** The role lists come first, because the team ranked those itself. */
export const needsFor = (lists: PickList[], stats: PickListStat[]): Need[] => [
  ...lists
    .slice(1)
    .map(list => ({ key: list.id, name: list.name, label: `${list.name}, from your list`, list })),
  ...stats.map(stat => ({
    key: stat.key,
    name: stat.label,
    label: `${stat.lowerIsBetter ? 'Lowest' : 'Best'} ${stat.label}`,
    stat,
  })),
  RELIABLE,
];

/** Matches it broke down in, or never showed up for. */
const failures = (team: TeamStats | undefined) =>
  (team?.brokeDownCount ?? 0) + (team?.noShowCount ?? 0);

export interface AvailableTeam {
  team: number;
  stats: TeamStats | undefined;
  group: 'main' | 'need' | 'rest' | 'doNotPick' | 'declined';
  /** Its place on the main list, or on the list for the need. */
  rank: number | null;
  /** For a captain who can still be picked. */
  captainOf: number | null;
}

const GROUPS: AvailableTeam['group'][] = ['main', 'need', 'rest', 'doNotPick', 'declined'];

/**
 * The teams nobody has picked: the main list, the list for the need, everyone else with the best
 * first, and then the ones to avoid. Captains on the main list are here too while they can be picked.
 */
export function availableTeams(
  { lists, selection, doNotPick }: PickListRecord,
  teams: { team: number; stats: TeamStats | undefined }[],
  need: Need,
  mainStat: PickListStat | undefined
): AvailableTeam[] {
  const main = lists[0]!.teams;
  const compareStats = (a: AvailableTeam, b: AvailableTeam) => {
    if (need.key === RELIABLE.key) {
      // A team that hasn't played hasn't shown that it's reliable.
      const unproven = Number(!a.stats?.matchCount) - Number(!b.stats?.matchCount);
      const difference = unproven || failures(a.stats) - failures(b.stats);
      if (difference) return difference;
    }
    const stat = need.stat ?? mainStat;
    if (!a.stats || !b.stats || !stat)
      return Number(!a.stats) - Number(!b.stats) || a.team - b.team;
    return byStat(stat)(a.stats, b.stats);
  };

  return teams
    .flatMap(({ team, stats }): AvailableTeam[] => {
      const spot = findTeam(selection, team);
      const mainRank = main.indexOf(team);
      if (spot && !(mainRank >= 0 && canTakeNextSpot(selection, team))) return [];
      const needRank = need.list?.teams.indexOf(team) ?? -1;
      const [group, rank] = selection.declined.includes(team)
        ? (['declined', null] as const)
        : doNotPick.includes(team)
          ? (['doNotPick', null] as const)
          : mainRank >= 0
            ? (['main', mainRank + 1] as const)
            : needRank >= 0
              ? (['need', needRank + 1] as const)
              : (['rest', null] as const);
      return [{ team, stats, group, rank, captainOf: spot?.alliance ?? null }];
    })
    .sort(
      (a, b) =>
        GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) ||
        (a.rank !== null && b.rank !== null ? a.rank - b.rank : compareStats(a, b))
    );
}

export interface TurnMessage {
  title: string;
  detail: string;
  tone: 'theirs' | 'yours' | 'filling' | 'done';
  /** The best main list team that is left, on the user's turn. */
  call: number | null;
}

export function describeTurn(
  selection: AllianceSelection,
  myTeam: number | null,
  filling: Spot | null,
  available: AvailableTeam[]
): TurnMessage {
  if (filling) {
    return {
      title: 'Choose the right team',
      detail: `For Alliance ${filling.alliance}, ${PICK_NAMES[filling.pick]}`,
      tone: 'filling',
      call: null,
    };
  }
  const next = nextSpot(selection);
  if (!next) {
    const detail = 'Tap a spot to fix a pick';
    return { title: 'All picks made', detail, tone: 'done', call: null };
  }
  if (next.pick === 0) {
    const title = `Who is captain of Alliance ${next.alliance}?`;
    return { title, detail: 'Add the captain, then its pick', tone: 'theirs', call: null };
  }
  const mine = myTeam === null ? null : (findTeam(selection, myTeam)?.alliance ?? null);
  if (mine === next.alliance) {
    const call = available.find(({ group }) => group === 'main')?.team ?? null;
    const isLast = next.alliance === (next.pick === 2 ? 1 : selection.alliances.length);
    const detail =
      call !== null
        ? `${call} is still available`
        : `${isLast ? 'Last pick of round' : 'Round'} ${next.pick}`;
    return { title: 'Your turn', detail, tone: 'yours', call };
  }
  const before = mine === null ? null : picksBefore(selection, mine);
  const detail =
    mine === null
      ? `Round ${next.pick}`
      : before === null
        ? 'Your alliance is full'
        : `${count(before, 'pick')} before yours`;
  return { title: `Alliance ${next.alliance} is choosing`, detail, tone: 'theirs', call: null };
}
