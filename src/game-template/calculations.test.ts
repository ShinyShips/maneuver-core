import { expect, it } from 'vitest';
import { strategyAnalysis } from './analysis';
import { calculateTeamStats } from './calculations';
import type { ScoutingEntry } from './scoring';

const match = (matchNumber: number, extra: Partial<ScoutingEntry> = {}, down = 0) =>
  ({
    id: `m${matchNumber}`,
    eventKey: '2026test',
    matchKey: `qm${matchNumber}`,
    matchNumber,
    teamNumber: 3314,
    allianceColor: 'red',
    scoutName: 'Casey',
    timestamp: matchNumber,
    gameData: {
      auto: { startPosition: 0, action1Count: 2, brokenDownCount: 0 },
      teleop: { brokenDownCount: down, brokenDownDuration: down * 1_000 },
      endgame: {},
    },
    ...extra,
  }) as ScoutingEntry;

const noShow = (matchNumber: number) =>
  match(matchNumber, {
    noShow: true,
    gameData: { auto: { startPosition: null }, teleop: {}, endgame: {} },
  });

it('keeps no-shows out of the averages and counts breakdowns once per match', () => {
  const played = calculateTeamStats([match(1), match(2)]);
  const stats = calculateTeamStats([match(1, {}, 3), match(2), noShow(3)]);
  expect(stats).toMatchObject({ matchCount: 2, brokeDownCount: 1, noShowCount: 1 });
  expect(stats.totalPoints).toBe(played.totalPoints);
  expect(stats.totalPoints).toBeGreaterThan(0);
  expect(stats.rawValues?.totalPoints).toHaveLength(2);
});

it('reports a team that never showed up', () => {
  expect(calculateTeamStats([noShow(1), noShow(2)])).toMatchObject({
    matchCount: 0,
    totalPoints: 0,
    noShowCount: 2,
  });
});

it('leaves matches the user excluded out of every count', () => {
  const excluded = { ignoreForStats: true };
  expect(
    calculateTeamStats([match(1), match(2, excluded, 1), { ...noShow(3), ...excluded }])
  ).toMatchObject({ matchCount: 1, brokeDownCount: 0, noShowCount: 0 });
});

it('shows the same thing on the team page', () => {
  const stats = strategyAnalysis.calculateBasicStats([
    match(1, {}, 1),
    match(2, { gameData: { ...match(2).gameData, endgame: { option2: true } } }),
    match(3),
    noShow(4),
  ] as never) as unknown as Record<string, unknown>;
  expect(stats).toMatchObject({ matchCount: 3, breakdownRate: 33, noShowRate: 25 });
  const results = stats.matchResults as { brokeDown: boolean; noShow: boolean }[];
  expect(results.map(result => result.brokeDown)).toEqual([true, false, false, false]);
  expect(results.map(result => result.noShow)).toEqual([false, false, false, true]);
});
