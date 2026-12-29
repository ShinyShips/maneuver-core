import type { DefenseRecord } from '@/core/types/pick-list-config';
import type { TeamStats } from '@/core/types/team-stats';
import { describe, expect, it } from 'vitest';
import {
  byStat,
  defendedBy,
  defendersOf,
  describeDefense,
  statText,
  type PickListStat,
} from './pickListStats';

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

describe('defense', () => {
  const record = (defender: number, target: number, very = 0, somewhat = 0, not = 0, more = 0) => ({
    defender,
    target,
    times: very + somewhat + not + more,
    very,
    somewhat,
    not,
  });
  const records: DefenseRecord[] = [
    record(4002, 3011, 0, 1),
    record(3006, 4006, 0, 0, 1),
    record(3006, 3011, 2),
    record(3001, 3011, 1),
  ];

  it('says how each time went', () => {
    expect(describeDefense(record(1, 2, 2))).toBe('2 times, very effective');
    expect(describeDefense(record(1, 2, 0, 0, 1))).toBe('once, not effective');
    expect(describeDefense(record(1, 2, 2, 0, 1))).toBe(
      '3 times: 2 very effective, 1 not effective'
    );
    expect(describeDefense(record(1, 2, 1, 0, 0, 1))).toBe('2 times: 1 very effective');
    expect(describeDefense(record(1, 2, 0, 0, 0, 1))).toBe('once');
  });

  it('answers for any target and any defender', () => {
    expect(defendersOf(records, 3011).map(({ defender }) => defender)).toEqual([3006, 3001, 4002]);
    expect(defendersOf(records, 4006).map(({ defender }) => defender)).toEqual([3006]);
    expect(defendersOf(records, 1)).toEqual([]);
    expect(defendedBy(records, 3006).map(({ target }) => target)).toEqual([3011, 4006]);
  });
});
