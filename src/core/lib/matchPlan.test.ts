import { useMatchPlan } from '@/core/hooks/useMatchPlan';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { drawStrokes, loadMatchPlan, poseIn, strategyView, type Stroke } from './matchPlan';

const layout = {
  BLUE_ALLIANCE_X_POSITION: 0.05,
  RED_ALLIANCE_X_POSITION: 0.95,
  TEAM_POSITION_TOP_Y: 0.2,
  TEAM_POSITION_MIDDLE_Y: 0.5,
  TEAM_POSITION_BOTTOM_Y: 0.8,
};
const line = (color = '#f00'): Stroke => ({
  points: [
    { x: 0.1, y: 0.1 },
    { x: 0.2, y: 0.2 },
  ],
  color,
  width: 0.005,
});
const image = (name: string) => `data:image/png;base64,${name}`;
const pose = { x: 0.4, y: 0.4, rotation: 45 };

describe('match plan', () => {
  it('is still there after a reload, with its teams and match', () => {
    const first = renderHook(useMatchPlan);
    act(() => {
      first.result.current.setMatchNumber('12');
      first.result.current.setTeam(4, 3314);
      first.result.current.setDrawing('teleop', image('a'));
      first.result.current.moveRobot('autonomous', 4, pose);
    });
    first.unmount();
    const { plan } = renderHook(useMatchPlan).result.current;
    expect(plan.matchNumber).toBe('12');
    expect(plan.teams).toEqual([null, null, null, null, 3314, null]);
    expect(plan.phases.teleop.drawing).toBe(image('a'));
    expect(plan.phases.autonomous.poses[4]).toEqual(pose);
  });

  it('undoes drawing and robot moves together, one phase at a time', () => {
    const { result } = renderHook(useMatchPlan);
    act(() => result.current.setDrawing('autonomous', image('a')));
    act(() => result.current.moveRobot('autonomous', 0, pose));
    act(() => result.current.setDrawing('teleop', image('b')));
    act(() => result.current.undo('autonomous'));
    expect(result.current.plan.phases.autonomous).toMatchObject({ drawing: image('a'), poses: {} });
    expect(result.current.plan.phases.teleop.drawing).toBe(image('b'));
    act(() => result.current.undo('autonomous'));
    expect(result.current.plan.phases.autonomous.drawing).toBeNull();
    expect(result.current.canUndo('autonomous')).toBe(false);
    expect(result.current.canUndo('teleop')).toBe(true);
  });

  it('clears every phase but keeps the teams, and can go back', () => {
    const { result } = renderHook(useMatchPlan);
    act(() => result.current.setTeam(0, 254));
    act(() => result.current.setDrawing('endgame', image('a')));
    act(() => result.current.moveRobot('teleop', 0, pose));
    let goBack = () => {};
    act(() => void (goBack = result.current.clearAll()));
    expect(result.current.plan.phases.endgame.drawing).toBeNull();
    expect(result.current.plan.phases.teleop.poses).toEqual({});
    expect(result.current.plan.teams[0]).toBe(254);
    act(() => goBack());
    expect(result.current.plan.phases.endgame.drawing).toBe(image('a'));
    expect(result.current.plan.phases.teleop.poses[0]).toEqual(pose);
  });

  it('keeps working when the storage is full', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    const { result } = renderHook(useMatchPlan);
    act(() => result.current.setDrawing('teleop', image('a')));
    expect(result.current.plan.phases.teleop.drawing).toBe(image('a'));
  });

  it('keeps drawings from earlier versions, even beside damaged data', () => {
    localStorage.setItem('matchPlan', '{"teams":"no","phases":7');
    localStorage.setItem('fieldStrategy_teleop', image('old'));
    const { result } = renderHook(useMatchPlan);
    expect(result.current.plan.teams).toEqual([null, null, null, null, null, null]);
    expect(result.current.plan.phases.teleop.drawing).toBe(image('old'));
    expect(localStorage.getItem('fieldStrategy_teleop')).toBe(image('old'));
  });

  it('starts each phase where the robots were in the one before', () => {
    const { phases } = loadMatchPlan();
    expect(poseIn(phases, 'endgame', 3, layout)).toMatchObject({ x: 0.05, y: 0.2 });
    expect(poseIn(phases, 'endgame', 0, layout)).toMatchObject({ x: 0.95, y: 0.8 });
    phases.teleop.poses[3] = pose;
    expect(poseIn(phases, 'endgame', 3, layout)).toEqual(pose);
    expect(poseIn(phases, 'autonomous', 3, layout)).toMatchObject({ x: 0.05 });
  });

  it('draws the same line on a flat and an upright field', () => {
    const spots = (upright: boolean, width: number, height: number) => {
      const calls: number[][] = [];
      const ctx = new Proxy({} as Record<string, unknown>, {
        get: (target, key: string) =>
          target[key] ??
          ((...args: number[]) => void (['moveTo', 'lineTo'].includes(key) && calls.push(args))),
      });
      drawStrokes(ctx as never, [line()], strategyView({ upright }), width, height);
      return { calls: calls.map(args => args.map(Math.round)), width: ctx.lineWidth };
    };
    expect(spots(false, 1000, 500)).toEqual({
      calls: [
        [100, 50],
        [200, 100],
      ],
      width: 5,
    });
    expect(spots(true, 500, 1000)).toEqual({
      calls: [
        [50, 900],
        [100, 800],
      ],
      width: 5,
    });
  });
});
