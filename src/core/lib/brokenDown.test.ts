import { describe, expect, it } from 'vitest';
import {
  didBreakDown,
  downTotals,
  endMatch,
  enterPhase,
  isDown,
  toggleDown,
  undoToggle,
  type DownPeriod,
} from './brokenDown';

const totals = (periods: DownPeriod[]) => [
  downTotals(periods, 'auto'),
  downTotals(periods, 'teleop'),
];
const none = { brokenDownCount: 0, brokenDownDuration: 0 };

describe('broken down time', () => {
  it('carries from auto into teleop and leaves out the endgame form', () => {
    let periods = toggleDown([], 'auto', 1_000);
    periods = enterPhase(periods, 'teleop', 5_000);
    expect(isDown(periods)).toBe(true);
    periods = endMatch(periods, 9_000);
    expect(totals(periods)).toEqual([
      { brokenDownCount: 1, brokenDownDuration: 4_000 },
      { brokenDownCount: 1, brokenDownDuration: 4_000 },
    ]);
  });

  it('adds up several breakdowns', () => {
    let periods: DownPeriod[] = [];
    for (const press of [1_000, 2_000, 5_000, 8_000])
      periods = toggleDown(periods, 'teleop', press);
    expect(isDown(periods)).toBe(false);
    expect(totals(periods)).toEqual([none, { brokenDownCount: 2, brokenDownDuration: 4_000 }]);
  });

  it('counts nothing in auto when the scout only goes back to look', () => {
    let periods = toggleDown([], 'teleop', 1_000);
    periods = enterPhase(periods, 'auto', 2_000);
    expect(isDown(periods)).toBe(true);
    periods = endMatch(enterPhase(periods, 'teleop', 3_000), 4_000);
    expect(totals(periods)).toEqual([none, { brokenDownCount: 1, brokenDownDuration: 3_000 }]);
  });

  it('is still down after coming back from endgame, without counting twice', () => {
    let periods = endMatch(toggleDown([], 'teleop', 1_000), 4_000);
    periods = enterPhase(periods, 'teleop', 60_000);
    expect(isDown(periods)).toBe(true);
    periods = endMatch(periods, 61_000);
    expect(totals(periods)[1]).toEqual({ brokenDownCount: 1, brokenDownDuration: 4_000 });
  });

  it('undoes one press', () => {
    const down = toggleDown([], 'teleop', 1_000);
    const driving = toggleDown(down, 'teleop', 2_000);
    expect(undoToggle(driving, down, 'teleop')).toEqual(down);
    expect(undoToggle(down, [], 'teleop')).toEqual([]);
  });

  it('undoing a breakdown in auto also removes it from teleop, but keeps separate ones', () => {
    let periods = enterPhase(toggleDown([], 'auto', 1_000), 'teleop', 2_000);
    periods = toggleDown(periods, 'teleop', 3_000);
    periods = toggleDown(periods, 'teleop', 8_000);
    periods = toggleDown(periods, 'teleop', 9_000);
    expect(totals(undoToggle(periods, [], 'auto'))).toEqual([
      none,
      { brokenDownCount: 1, brokenDownDuration: 1_000 },
    ]);
  });

  it('counts a match once, and ignores matches from before this was recorded', () => {
    expect(didBreakDown({ gameData: { auto: none, teleop: { brokenDownCount: 2 } } })).toBe(true);
    expect(didBreakDown({ gameData: { auto: none, teleop: none } })).toBe(false);
    expect(didBreakDown({ gameData: { endgame: { option2: true } } })).toBe(false);
    expect(didBreakDown({})).toBe(false);
  });
});
