import { describe, expect, it } from 'vitest';
import {
  defendedBy,
  defendersOf,
  defenseIn,
  defenseRecords,
  defenseText,
  describeDefense,
  mergeRecords,
  type DefenseRecord,
} from './defense';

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
    expect(describeDefense(record(1, 2, 2, 0, 1))).toBe('3 times (2 very, 1 not effective)');
    expect(describeDefense(record(1, 2, 1, 0, 0, 1))).toBe('2 times (1 very effective)');
    expect(describeDefense(record(1, 2, 0, 0, 0, 1))).toBe('once');
  });

  it('answers for any target and any defender', () => {
    expect(defendersOf(records, 3011).map(({ defender }) => defender)).toEqual([3006, 3001, 4002]);
    expect(defendersOf(records, 4006).map(({ defender }) => defender)).toEqual([3006]);
    expect(defendersOf(records, 1)).toEqual([]);
    expect(defendedBy(records, 3006).map(({ target }) => target)).toEqual([3011, 4006]);
  });
});

describe('from scouted matches', () => {
  const match = (teamNumber: number, defense: unknown, more = {}) => ({
    teamNumber,
    gameData: { teleop: { defense } },
    ...more,
  });
  const very = { team: 3011, result: 'very' };
  const not = { team: 3011, result: 'not' };

  it('adds up every time one robot defended another', () => {
    expect(
      defenseRecords([
        match(3006, [very, not]),
        match(3006, [very, { team: 4006, result: 'somewhat' }]),
        match(4002, [very]),
        match(3006, undefined),
      ])
    ).toEqual([
      { defender: 3006, target: 3011, times: 3, very: 2, somewhat: 0, not: 1 },
      { defender: 3006, target: 4006, times: 1, very: 0, somewhat: 1, not: 0 },
      { defender: 4002, target: 3011, times: 1, very: 1, somewhat: 0, not: 0 },
    ]);
  });

  it('leaves out matches that stats leave out', () => {
    expect(
      defenseRecords([
        match(3006, [very], { noShow: true }),
        match(3006, [very], { ignoreForStats: true }),
      ])
    ).toEqual([]);
  });

  it('ignores damaged plays from other devices', () => {
    const damaged = [
      null,
      'x',
      { team: 0, result: 'very' },
      { team: '3011', result: 'very' },
      { team: 5, result: 'great' },
      very,
    ];
    expect(defenseIn(match(1, damaged))).toEqual([very]);
    expect(defenseIn(match(1, 'x'))).toEqual([]);
    expect(defenseIn({})).toEqual([]);
    expect(defenseText([very, { team: 4006, result: 'not' }, null])).toBe('3011 very; 4006 not');
  });

  it('adds up two events without changing either', () => {
    const [first] = defenseRecords([match(3006, [very])]);
    expect(mergeRecords([first!, first!])).toEqual([{ ...first, times: 2, very: 2 }]);
    expect(first!.times).toBe(1);
  });
});
