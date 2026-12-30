import type { TeamStats } from '@/core/types/team-stats';
import { expect, it } from 'vitest';
import { DEFAULT_SORT, shownStat, sortTeams, type EventTeam } from './teamSort';

const team = (number: number, totalPoints?: number): EventTeam => ({
  team: number,
  stats:
    totalPoints === undefined
      ? undefined
      : ({ teamNumber: number, matchCount: 5, totalPoints } as TeamStats),
});
const teams = [team(4), team(3, 20), team(1, 50), team(2, 30)];
const order = (sortBy: string, doNotPick: number[] = []) =>
  sortTeams(teams, sortBy, doNotPick).map(entry => entry.team);

it('puts the best first, then teams nobody has seen, then the ones to avoid', () => {
  expect(DEFAULT_SORT).toBe('totalPoints');
  expect(order('totalPoints')).toEqual([1, 2, 3, 4]);
  expect(order('totalPoints', [1])).toEqual([2, 3, 4, 1]);
  expect(order('teamNumber', [1])).toEqual([2, 3, 4, 1]);
});

it('always shows a stat, even when sorted by number', () => {
  expect(shownStat('teamNumber').label).toBe(shownStat('totalPoints').label);
  expect(shownStat('totalPoints').read(teams[1]!.stats)).toBe('20');
  expect(shownStat('matchCount').read(teams[1]!.stats)).toBe('5');
  expect(shownStat('matchCount').read(undefined)).toBe('—');
});
