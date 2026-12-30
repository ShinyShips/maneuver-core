import { fieldMap2026 } from '@/core/testing/fieldMap2026';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PathRecorder, type PathRecorderProps } from './PathRecorder';
import type { PathWaypoint } from './types';

let saved: PathWaypoint[] = [];

function Recorder(props: Partial<PathRecorderProps>) {
  const [actions, setActions] = useState<PathWaypoint[]>(props.actions ?? []);
  saved = actions;
  return (
    <PathRecorder
      config={fieldMap2026}
      phase="auto"
      alliance="blue"
      onAddAction={action => setActions(previous => [...previous, action])}
      onUndo={() => setActions(previous => previous.slice(0, -1))}
      {...props}
      actions={actions}
    />
  );
}

/** Keyboard clicks work without a real pointer. */
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getAllByRole('button', { name })[0]!);
const key = (name: string) => fireEvent.keyDown(document.body, { key: name });
const isShown = (name: string | RegExp) => screen.queryAllByRole('button', { name }).length > 0;

/** Moves a finger across the field, which is 1000 by 500 here. */
function draw(...points: [number, number][]) {
  const surface = screen.getByTestId('field-surface');
  const send = (type: string, [x, y]: [number, number]) =>
    fireEvent(
      surface,
      Object.assign(new MouseEvent(type, { bubbles: true, clientX: x * 1000, clientY: y * 500 }), {
        pointerId: 1,
      })
    );
  send('pointerdown', points[0]!);
  points.slice(1).forEach(point => send('pointermove', point));
  send('pointerup', points.at(-1)!);
}

const summary = () =>
  saved.map(({ id: _id, timestamp: _timestamp, ...rest }) => {
    void _id;
    void _timestamp;
    return rest;
  });

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 1000,
    height: 500,
  } as DOMRect);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => vi.useRealTimers());

describe('the 2026 game from a config alone', () => {
  it('records an auto that crosses the field, scores and climbs', () => {
    render(<Recorder />);
    expect(isShown('Depot')).toBe(false);
    press(/Left Trench/);
    press('Confirm start');
    press(/Depot/);
    expect(isShown(/Foul/)).toBe(false);
    press(/Trench/);
    // The robot is in the neutral zone now, so different buttons show.
    expect(isShown(/Depot/)).toBe(false);
    expect(isShown(/Foul/)).toBe(true);
    press(/Collect/);
    draw([0.5, 0.6]);
    press(/Bump/);
    press(/Score/);
    draw([0.1, 0.2], [0.15, 0.3], [0.2, 0.4]);
    press('+8');
    press('+3');
    press('+3');
    press('Take back');
    press('Save fuel');
    press(/Climb/);
    press('Side');
    fireEvent.change(screen.getByLabelText('Seconds left'), { target: { value: '4' } });
    press('Climbed');

    expect(summary()).toEqual([
      { type: 'start', position: { x: 0.28, y: 0.13 }, startPosition: 0 },
      {
        type: 'collect',
        element: 'depot',
        position: { x: 0.09, y: 0.29 },
        actionType: 'depotCollect',
        amount: 8,
      },
      { type: 'traversal', element: 'trench1', position: { x: 0.31, y: 0.13 } },
      { type: 'collect', element: 'collect_neutral', position: { x: 0.5, y: 0.6 }, amount: 8 },
      { type: 'traversal', element: 'bump1', position: { x: 0.31, y: 0.32 } },
      {
        type: 'score',
        element: 'hub',
        position: { x: 0.1, y: 0.2 },
        pathPoints: [
          { x: 0.1, y: 0.2 },
          { x: 0.15, y: 0.3 },
          { x: 0.2, y: 0.4 },
        ],
        actionType: 'fuelScored',
        amount: 11,
        label: '+11',
        data: { shotType: 'onTheMove' },
      },
      {
        type: 'climb',
        element: 'tower',
        position: { x: 0.1, y: 0.53 },
        actionType: 'autoClimb',
        label: 'L1 success',
        data: { climbLocation: 'side', climbStartTimeSecRemaining: 4, climbResult: 'success' },
      },
    ]);
  });

  it('records a teleop by tapping zones', () => {
    render(<Recorder phase="teleop" />);
    expect(isShown(/Pass|Steal|Defense/)).toBe(false);
    press('Opponent');
    press(/Steal/);
    press(/Steal/);
    expect(
      within(screen.getAllByRole('button', { name: /Steal/ })[0]!).getByText('2')
    ).toBeVisible();
    press('Alliance');
    press(/Climb/);
    press('Level 3');
    press('Failed');
    expect(
      saved.map(({ type, amount, actionType, data }) => [type, amount, actionType, data])
    ).toEqual([
      ['steal', undefined, undefined, undefined],
      ['steal', undefined, undefined, undefined],
      ['climb', undefined, undefined, { climbLevel: 3, climbResult: 'fail' }],
    ]);
  });

  it('has a Defense button in every teleop zone, which opens the form that core owns', () => {
    const onDefense = vi.fn();
    render(<Recorder phase="teleop" defenseCount={2} onDefense={onDefense} />);
    for (const zone of ['Alliance', 'Neutral', 'Opponent']) {
      press(zone);
      // Only the one on the field, not another above it.
      const buttons = screen.getAllByRole('button', { name: /Defense/ });
      expect(buttons).toHaveLength(1);
      expect(within(buttons[0]!).getByText('2')).toBeVisible();
      press(/Defense/);
    }
    expect(onDefense).toHaveBeenCalledTimes(3);
    expect(saved).toEqual([]);
  });

  it('leaves Defense out of auto and reported autos, and shows it above a field without one', () => {
    const onDefense = vi.fn();
    const teleop = render(<Recorder phase="teleop" />);
    press('Neutral');
    expect(isShown(/Defense/)).toBe(false);
    teleop.unmount();
    const reported = render(<Recorder mode="reported" startPosition={3} onDefense={onDefense} />);
    expect(isShown(/Defense/)).toBe(false);
    reported.unmount();

    const { phases } = fieldMap2026;
    const neutral = ['pass'];
    const teleopPhase = {
      ...phases.teleop,
      elements: { ...phases.teleop.elements, neutral },
    };
    render(
      <Recorder
        phase="teleop"
        config={{ ...fieldMap2026, phases: { ...phases, teleop: teleopPhase } }}
        onDefense={onDefense}
      />
    );
    press('Neutral');
    press('Defense');
    expect(onDefense).toHaveBeenCalledTimes(1);
  });

  it('follows the scout options', () => {
    render(
      <Recorder
        phase="teleop"
        scoutOptions={{ disableHubFuelScoringPopup: true, teleopTapOnly: true }}
      />
    );
    press('Alliance');
    press(/Score/);
    draw([0.1, 0.2], [0.2, 0.4]);
    expect(summary()).toEqual([
      {
        type: 'score',
        element: 'hub',
        position: { x: 0.1, y: 0.2 },
        actionType: 'fuelScored',
        data: { shotType: 'stationary' },
      },
    ]);
  });
});

const started: PathWaypoint = {
  id: 'start',
  type: 'start',
  position: { x: 0.28, y: 0.13 },
  startPosition: 0,
  timestamp: Date.now(),
};

describe('recording', () => {
  it("saves Red from Blue's side of the field", () => {
    render(<Recorder alliance="red" actions={[started]} />);
    press(/Collect/);
    draw([0.9, 0.3]);
    expect(saved.at(-1)!.position).toEqual({ x: 0.1, y: 0.7 });
  });

  it('saves the same spot when the field is turned around', () => {
    localStorage.setItem('fieldRotation', 'true');
    render(<Recorder actions={[started]} />);
    press(/Collect/);
    draw([0.9, 0.3]);
    expect(saved.at(-1)!.position).toEqual({ x: 0.1, y: 0.7 });
  });

  it('tells a shaky tap from a short line by distance, not by how often the screen reports', () => {
    render(<Recorder actions={[started]} />);
    press(/Collect/);
    draw(
      [0.1, 0.3],
      [0.101, 0.3],
      [0.102, 0.3],
      [0.103, 0.3],
      [0.104, 0.3],
      [0.105, 0.3],
      [0.106, 0.3],
      [0.107, 0.3]
    );
    expect(saved.at(-1)!.pathPoints).toBeUndefined();
    press(/Collect/);
    draw([0.1, 0.3], [0.13, 0.3]);
    expect(saved.at(-1)!.pathPoints).toHaveLength(2);
  });

  it('keeps lines small and inside the zone', () => {
    render(<Recorder actions={[started]} />);
    press(/Collect/);
    draw(...Array.from({ length: 400 }, (_, index): [number, number] => [index / 400, 0.5]));
    const points = saved.at(-1)!.pathPoints!;
    expect(points.length).toBeLessThan(60);
    expect(Math.max(...points.map(({ x }) => x))).toBe(0.309);
    expect(JSON.stringify(points)).not.toMatch(/\.\d{4}/);
  });

  it('undoes one action and goes back to the right zone', () => {
    render(<Recorder actions={[started]} />);
    press(/Trench/);
    expect(isShown(/Foul/)).toBe(true);
    press('Undo');
    expect(isShown(/Depot/)).toBe(true);
    expect(saved).toHaveLength(1);
  });

  it('cancels with Escape without saving anything', () => {
    render(<Recorder actions={[started]} />);
    key('s');
    expect(screen.getByRole('status')).toHaveTextContent('Score: tap or draw where it happened');
    key('Escape');
    key('f');
    expect(screen.getByRole('dialog', { name: 'Climb' })).toBeVisible();
    key('Escape');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(saved).toHaveLength(1);
  });

  it('works from the keyboard alone', () => {
    const onProceed = vi.fn();
    render(<Recorder onProceed={onProceed} />);
    key('3');
    expect(screen.getByRole('heading', { name: 'Right Bump' })).toBeVisible();
    key(' ');
    key('c');
    key('1');
    key('z');
    expect(saved.map(({ type }) => type)).toEqual(['start', 'collect']);
    key('Enter');
    expect(onProceed).toHaveBeenCalledTimes(1);
  });

  it('records nothing while the robot is broken down', () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <Recorder actions={[started]} isBrokenDown onBrokenDownToggle={onToggle} />
    );
    expect(screen.getByRole('button', { name: /Depot/ })).toBeDisabled();
    key('c');
    expect(saved).toHaveLength(1);
    press('Robot is driving again');
    expect(onToggle).toHaveBeenCalled();
    rerender(<Recorder isBrokenDown={false} onBrokenDownToggle={onToggle} />);
    key('c');
    expect(saved).toHaveLength(2);
  });

  it('skips the start step for a reported auto, and ignores match state', () => {
    localStorage.setItem('brokenDownPeriods', '[{"phase":"auto","start":1,"end":null}]');
    render(
      <Recorder mode="reported" startPosition={3} onBrokenDownToggle={vi.fn()} onNoShow={vi.fn()} />
    );
    expect(summary()).toEqual([
      { type: 'start', position: { x: 0.28, y: 0.68 }, startPosition: 3 },
    ]);
    expect(isShown(/Broken|No Show/)).toBe(false);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    press(/Depot/);
    expect(saved).toHaveLength(2);
  });

  it('offers No Show only before the robot has a start position', () => {
    const { unmount } = render(<Recorder onNoShow={vi.fn()} />);
    expect(isShown('No Show')).toBe(true);
    unmount();
    render(<Recorder actions={[started]} onNoShow={vi.fn()} />);
    expect(isShown('No Show')).toBe(false);
  });

  it('moves on by itself once, if the scout asked for that', () => {
    vi.useFakeTimers({ now: started.timestamp });
    const onProceed = vi.fn();
    const props = { actions: [started], onProceed, scoutOptions: { autoAdvanceToTeleop: true } };
    const first = render(<Recorder {...props} />);
    act(() => void vi.advanceTimersByTime(19_000));
    expect(onProceed).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1_500));
    expect(onProceed).toHaveBeenCalledTimes(1);
    first.unmount();
    render(<Recorder {...props} />);
    act(() => void vi.advanceTimersByTime(1_000));
    expect(onProceed).toHaveBeenCalledTimes(1);
  });
});
