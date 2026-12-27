import type { PathWaypoint } from '@/core/field-map/types';
import type { PitScoutingEntryBase } from '@/core/types/pit-scouting';
import type { ScoutingEntryBase } from '@/types/scouting-entry';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutoPlayback, ownProgress } from './autoPlayback';
import { emptyPhases, poseIn, DEFAULT_LAYOUT } from './matchPlan';
import { autoEnds, collectTeamAutos, describeAuto, groupByStart } from './teamAutos';

const waypoint = (type: string, x: number, y: number, extra = {}): PathWaypoint => ({
  id: `${type}${x}`,
  type,
  position: { x, y },
  timestamp: 1,
  ...extra,
});
const path = (startPosition: number) => [
  waypoint('start', 0.4, 0.1 + startPosition * 0.4, { startPosition }),
  waypoint('score', 0.2, 0.5),
];
const match = (matchNumber: number, startPosition: number, extra = {}) =>
  ({
    id: `m${matchNumber}`,
    teamNumber: 254,
    matchNumber,
    matchKey: `2027casj_qm${matchNumber}`,
    eventKey: '2027casj',
    timestamp: matchNumber,
    gameData: { auto: { autoPath: path(startPosition) } },
    ...extra,
  }) as unknown as ScoutingEntryBase<Record<string, unknown>>;
const config = {
  symmetry: 'rotate' as const,
  startPoints: [0, 1, 2].map(position => ({
    position,
    label: `Start ${position}`,
    x: 0.4,
    y: 0.1 + position * 0.4,
  })),
  actions: { score: { label: 'Score', color: '#fff' } },
};

describe('the autos of a team', () => {
  it('come from matches scouted on the map, newest first', () => {
    const autos = collectTeamAutos(
      [
        match(3, 0),
        match(9, 1),
        match(10, 1, { noShow: true }),
        match(11, 1, { gameData: { auto: { action1Count: 3 } } }),
        match(4, 1, { matchKey: 'sf4m1' }),
      ],
      []
    );
    expect(autos.map(({ name, startPosition }) => [name, startPosition])).toEqual([
      ['Match 9', 1],
      ['SF4M1', 1],
      ['Match 3', 0],
    ]);
  });

  it('use the newest version of a reported auto that is in more than one report', () => {
    const report = (eventKey: string, auto: object) =>
      ({
        teamNumber: 254,
        eventKey,
        gameData: { reportedAutos: { a: { id: 'a', actions: path(0), ...auto } } },
      }) as unknown as PitScoutingEntryBase;
    const early = report('2027early', { name: 'Old', updatedAt: 1 });
    expect(
      collectTeamAutos([], [early, report('2027casj', { name: 'New', updatedAt: 2 })])
    ).toMatchObject([{ name: 'New', eventKey: '2027casj', source: 'reported' }]);
    expect(
      collectTeamAutos(
        [],
        [early, report('2027casj', { name: 'Old', updatedAt: 3, deleted: true })]
      )
    ).toEqual([]);
  });

  it('are grouped with the start nearest to the robot first, for either alliance', () => {
    const autos = collectTeamAutos([match(1, 0), match(2, 2), match(3, 2)], []);
    const labels = (slot: number, robot: { x: number; y: number }) =>
      groupByStart(autos, config, slot, robot).map(({ label }) => label);
    expect(labels(3, { x: 0.05, y: 0.2 })).toEqual(['Start 0', 'Start 2']);
    expect(labels(3, { x: 0.05, y: 0.8 })).toEqual(['Start 2', 'Start 0']);
    // Red's side is turned around, so the same spot is near the other end.
    expect(labels(0, { x: 0.95, y: 0.8 })).toEqual(['Start 0', 'Start 2']);
  });

  it('with a start the season does not know are still listed', () => {
    const autos = collectTeamAutos([match(1, 7)], []);
    expect(groupByStart(autos, config, 3, { x: 0, y: 0 })).toMatchObject([
      { label: 'Other starts', autos: [{ name: 'Match 1' }] },
    ]);
  });

  it('are described by what the robot does', () => {
    expect(describeAuto([...path(0), waypoint('score', 0.3, 0.3)], config)).toBe('2 × Score');
    expect(describeAuto(path(0).slice(0, 1), config)).toBe('No actions');
  });
});

it('puts a robot where its auto starts and ends, unless it was moved', () => {
  const phases = emptyPhases();
  const ends = autoEnds({ actions: path(0) }, 0, 'rotate');
  const at = (phase: 'autonomous' | 'teleop' | 'endgame') => {
    const { x, y } = poseIn(phases, phase, 0, DEFAULT_LAYOUT, ends);
    return [x, y].map(value => Number(value.toFixed(3)));
  };
  expect([at('autonomous'), at('teleop'), at('endgame')]).toEqual([
    [0.6, 0.9],
    [0.8, 0.5],
    [0.8, 0.5],
  ]);
  phases.autonomous.poses[0] = { x: 0.7, y: 0.7, rotation: 0 };
  expect([at('autonomous'), at('teleop')]).toEqual([
    [0.7, 0.7],
    [0.8, 0.5],
  ]);
  phases.teleop.poses[0] = { x: 0.1, y: 0.1, rotation: 0 };
  expect(at('endgame')).toEqual([0.1, 0.1]);
});

describe('playback', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('pauses, continues, and starts over at the end', () => {
    const playback = createAutoPlayback();
    playback.play(1);
    vi.advanceTimersByTime(2_000);
    playback.pause();
    const { progress } = playback.getState();
    expect(progress).toBeGreaterThan(0.3);
    expect(progress).toBeLessThan(0.5);
    vi.advanceTimersByTime(1_000);
    expect(playback.getState()).toEqual({ progress, isPlaying: false });
    playback.play(1);
    vi.advanceTimersByTime(10_000);
    expect(playback.getState()).toEqual({ progress: 1, isPlaying: false });
    playback.play(1);
    expect(playback.getState()).toEqual({ progress: 0, isPlaying: true });
    playback.stop();
  });

  it('moves every robot at the same speed', () => {
    expect(ownProgress(0.25, 1, 2)).toBe(0.5);
    expect(ownProgress(0.75, 1, 2)).toBe(1);
    expect(ownProgress(0.75, 2, 2)).toBe(0.75);
  });
});
