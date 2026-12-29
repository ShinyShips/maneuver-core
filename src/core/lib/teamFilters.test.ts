import type { TeamStats } from '@/core/types/team-stats';
import { filterGroupSelectionModes, filterOptions } from '@/game-template/pick-list-config';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { passesFilters, toggleFilter } from './teamFilters';

const scores = (points: number) => (team: TeamStats) => team.totalPoints >= points;

beforeEach(() => {
  filterOptions.push(
    { id: 'good', label: 'Good', group: 'Scoring', predicate: scores(20) },
    { id: 'great', label: 'Great', group: 'Scoring', predicate: scores(40) },
    { id: 'safe', label: 'Safe', predicate: team => !team.brokeDownCount }
  );
  filterGroupSelectionModes.Scoring = 'single';
});
afterEach(() => {
  filterOptions.length = 0;
  delete filterGroupSelectionModes.Scoring;
});

it('allows one filter in a group that says so, and several elsewhere', () => {
  expect(toggleFilter(['good', 'safe'], 'great')).toEqual(['safe', 'great']);
  expect(toggleFilter(['good'], 'safe')).toEqual(['good', 'safe']);
  expect(toggleFilter(['good', 'safe'], 'good')).toEqual(['safe']);
  expect(toggleFilter(['good'], 'unknown')).toEqual(['good']);
});

it('needs every filter to match, which a team without stats never does', () => {
  const team = { totalPoints: 30, brokeDownCount: 1 } as TeamStats;
  expect(passesFilters(team, ['good'])).toBe(true);
  expect(passesFilters(team, ['good', 'safe'])).toBe(false);
  expect(passesFilters(undefined, ['good'])).toBe(false);
  expect(passesFilters(undefined, [])).toBe(true);
});
