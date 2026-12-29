import type { TeamStats } from '@/core/types/team-stats';
import { describe, expect, it } from 'vitest';
import { byStat, statText, type PickListStat } from './pickListStats';

const points: PickListStat = {
  key: 'totalPoints',
  label: 'Points',
  isPercentage: false,
  lowerIsBetter: false,
};
const cycle: PickListStat = { ...points, key: 'teleop.cycleTime', lowerIsBetter: true };

const team = (teamNumber: number, totalPoints: number, cycleTime: number, matchCount = 5) =>
  ({ teamNumber, matchCount, totalPoints, teleop: { cycleTime } }) as unknown as TeamStats;
const teams = [team(3, 10, 8), team(9, 0, 0, 0), team(1, 30.25, 12), team(2, 10, 6)];
const order = (stat: PickListStat) => [...teams].sort(byStat(stat)).map(t => t.teamNumber);

describe('stats', () => {
  it('puts the best first, and teams without matches last', () => {
    expect(order(points)).toEqual([1, 2, 3, 9]);
    // A team that never played has a cycle time of 0, which isn't the fastest.
    expect(order(cycle)).toEqual([2, 3, 1, 9]);
  });

  it('shows a value the way the season does, and nothing for a team without matches', () => {
    expect(statText(teams[2], points)).toBe('30.3');
    expect(statText(teams[0], { ...points, isPercentage: true })).toBe('10%');
    expect(statText(teams[1], points)).toBe('—');
    expect(statText(undefined, points)).toBe('—');
  });
});
