import { needsFor, type Need } from '@/core/lib/allianceBoard';
import type { PickListStat } from '@/core/lib/pickListStats';
import type { PickList } from '@/core/lib/pickListStorage';
import type { DefenseRecord } from '@/core/types/pick-list-config';
import type { TeamStats } from '@/core/types/team-stats';
import { describe, expect, it } from 'vitest';
import { compareTeams, type LookedUpTeam, type Season } from './teamComparison';

const fuel: PickListStat = {
  key: 'totalPoints',
  label: 'Avg. fuel',
  isPercentage: false,
  lowerIsBetter: false,
};
const cycle: PickListStat = {
  key: 'teleop.cycleTime',
  label: 'Cycle time',
  isPercentage: false,
  lowerIsBetter: true,
};
const defense: DefenseRecord[] = [
  { defender: 3006, target: 3011, times: 2, very: 2, somewhat: 0, not: 0 },
  { defender: 3006, target: 4006, times: 1, very: 0, somewhat: 0, not: 1 },
];
const season: Season = {
  stats: [fuel, cycle],
  roles: [
    { key: 'defense', label: 'Defense', first: 'defense' },
    { key: 'scoring', label: 'Scoring', first: 'totalPoints' },
  ],
  defense,
};
const list = (id: string, role: string | null): PickList => ({ id, name: id, role, teams: [] });
const needs = needsFor(
  [list('main', null), list('d', 'defense'), list('s', 'scoring'), list('x', null)],
  season.stats
);
const need = (key: string): Need => needs.find(candidate => candidate.key === key)!;

const team = (
  number: number,
  totalPoints: number,
  brokeDownCount: number,
  more: Partial<LookedUpTeam> = {}
): LookedUpTeam => ({
  team: number,
  note: undefined,
  comments: [],
  stats: {
    teamNumber: number,
    matchCount: 10,
    totalPoints,
    brokeDownCount,
    noShowCount: 0,
    teleop: { cycleTime: 100 - totalPoints },
  } as unknown as TeamStats,
  ...more,
});
const defender = team(3006, 14, 2, { note: 'Great defense, tippy', comments: ['Qual 27: tipped'] });
const driver = team(4002, 21, 0);
const keys = (key: string, teams = [defender, driver], during = season) =>
  compareTeams(teams, need(key), during).map(row => row.key);
const row = (key: string, teams = [defender, driver]) =>
  compareTeams(teams, need('totalPoints'), season).find(candidate => candidate.key === key)!.cells;

describe('what comes first', () => {
  const rest = ['breakdowns', 'noShows', 'note', 'comments'];

  it('is what the need is about', () => {
    expect(keys('d')).toEqual(['defense', ...rest, 'totalPoints', 'teleop.cycleTime', 'matches']);
    expect(keys('teleop.cycleTime')).toEqual([
      'teleop.cycleTime',
      ...rest,
      'totalPoints',
      'defense',
      'matches',
    ]);
    expect(keys('s')[0]).toBe('totalPoints');
  });

  it('is breakdowns if reliability matters, or the list has no role', () => {
    expect(keys('reliable')[0]).toBe('breakdowns');
    expect(keys('x')[0]).toBe('breakdowns');
  });

  it('leaves out what nobody has', () => {
    expect(keys('d', [driver], { ...season, defense: null })).toEqual([
      'breakdowns',
      'noShows',
      'totalPoints',
      'teleop.cycleTime',
      'matches',
    ]);
  });
});

describe('the better value', () => {
  it('can be the higher or the lower one', () => {
    expect(row('totalPoints').map(({ isBest }) => isBest)).toEqual([false, true]);
    expect(row('teleop.cycleTime').map(({ isBest }) => isBest)).toEqual([false, true]);
    expect(row('breakdowns').map(({ isBest }) => isBest)).toEqual([false, true]);
  });

  it('is not marked for one team or a tie, and never for defense', () => {
    expect(row('totalPoints', [defender])[0]!.isBest).toBeNull();
    expect(row('noShows').map(({ isBest }) => isBest)).toEqual([null, null]);
    expect(row('defense').map(({ isBest }) => isBest)).toEqual([null, null]);
  });

  it('is never a team without matches', () => {
    const unseen = { team: 9, stats: undefined, note: undefined, comments: [] };
    expect(row('totalPoints', [defender, unseen])).toEqual([
      { lines: ['14'], isBest: null },
      { lines: ['—'], isBest: null },
    ]);
    expect(row('totalPoints', [defender, driver, unseen])[2]!.isBest).toBe(false);
  });
});

it('lists each team a defender has defended, and how it went', () => {
  expect(row('defense').map(({ lines }) => lines)).toEqual([
    ['3011: 2 times, very effective', '4006: once, not effective'],
    ['—'],
  ]);
});
