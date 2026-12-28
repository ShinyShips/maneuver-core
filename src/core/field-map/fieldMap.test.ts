import { describe, expect, it, vi } from 'vitest';
import { boundsToScreen, toField, toScreen, type FieldView } from './coordinates';
import { drawPath } from './drawPath';
import { cutSegments, lengthOf, positionAt, toSegments, totalLength } from './replay';
import type { PathWaypoint } from './types';

const views = (['red', 'blue'] as const).flatMap(alliance =>
  (['rotate', 'mirror'] as const).flatMap(symmetry =>
    [false, true].flatMap(rotated =>
      [false, true].map((upright): FieldView => ({ alliance, symmetry, rotated, upright }))
    )
  )
);

describe('coordinates', () => {
  it.each(views)('converts to the screen and back: %o', view => {
    const point = { x: 0.13, y: 0.71 };
    const back = toField(toScreen(point, view), view);
    expect(back.x).toBeCloseTo(point.x);
    expect(back.y).toBeCloseTo(point.y);
  });

  it('shows Red on the other side, turned or reflected to match the field', () => {
    const corner = { x: 0.1, y: 0.2 };
    expect(toScreen(corner, { alliance: 'red', symmetry: 'rotate' })).toEqual({ x: 0.9, y: 0.8 });
    expect(toScreen(corner, { alliance: 'red', symmetry: 'mirror' })).toEqual({ x: 0.9, y: 0.2 });
  });

  it('puts Red at the top of an upright field', () => {
    const wall = { x: 0, y: 0.5 };
    expect(toScreen(wall, { alliance: 'red', symmetry: 'rotate', upright: true }).y).toBe(0);
    expect(toScreen(wall, { alliance: 'blue', symmetry: 'rotate', upright: true }).y).toBe(1);
  });

  it('keeps an area the right way round', () => {
    const bounds = { xMin: 0, xMax: 0.3, yMin: 0.1, yMax: 0.4 };
    const shown = boundsToScreen(bounds, { alliance: 'red', symmetry: 'rotate' });
    expect(shown.xMin).toBeCloseTo(0.7);
    expect(shown.xMax).toBeCloseTo(1);
    expect(shown.yMin).toBeCloseTo(0.6);
    expect(shown.yMax).toBeCloseTo(0.9);
  });
});

const at = (x: number, y: number, extra: Partial<PathWaypoint> = {}): PathWaypoint => ({
  id: `${x}-${y}`,
  type: 'score',
  position: { x, y },
  timestamp: 0,
  ...extra,
});
const path = [
  at(0, 0, { type: 'start' }),
  at(0.4, 0, {
    pathPoints: [
      { x: 0.4, y: 0 },
      { x: 0.4, y: 0.4 },
    ],
  }),
  at(0.6, 0.4),
];

describe('replay', () => {
  it('joins actions and drawn lines into one path', () => {
    const segments = toSegments(path);
    expect(segments.map(segment => !!segment.drawnFor)).toEqual([false, true, false]);
    expect(totalLength(segments)).toBeCloseTo(1);
    expect(toSegments(path, false)).toHaveLength(1);
  });

  it('finds the robot anywhere along the path', () => {
    const expected = [
      [0, 0, 0],
      [0.2, 0.2, 0],
      [0.6, 0.4, 0.2],
      [1, 0.6, 0.4],
      [7, 0.6, 0.4],
    ] as const;
    for (const [progress, x, y] of expected) {
      expect(positionAt(path, progress)!.x).toBeCloseTo(x);
      expect(positionAt(path, progress)!.y).toBeCloseTo(y);
    }
  });

  it('covers exactly as much as asked for', () => {
    expect(totalLength(cutSegments(toSegments(path), 0.35))).toBeCloseTo(0.35);
    expect(cutSegments(toSegments(path), 0)).toEqual([]);
    expect(lengthOf([])).toBe(0);
    expect(positionAt([], 0.5)).toBeUndefined();
    expect(positionAt([path[0]!], 0.5)).toEqual({ x: 0, y: 0 });
  });
});

describe('drawing', () => {
  const config = {
    actions: { score: { label: 'Score', color: '#0f0' }, block: { label: 'Block', color: '#00f' } },
    elements: { wall: { marker: false } as never },
  };
  const draw = (view: Partial<FieldView>, waypoints = path) => {
    const calls: [string, ...unknown[]][] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (target, key: string) =>
        key in target
          ? target[key]
          : (...args: unknown[]) => {
              calls.push([key, ...args]);
              return key === 'measureText' ? { width: 10 } : undefined;
            },
    });
    drawPath(ctx as unknown as CanvasRenderingContext2D, {
      waypoints,
      config,
      view: { alliance: 'blue', symmetry: 'rotate', ...view },
      width: 1000,
      height: 500,
    });
    return calls;
  };

  it('draws Red where Red really drove', () => {
    const starts = (alliance: 'red' | 'blue') =>
      draw({ alliance }).find(([name]) => name === 'moveTo');
    expect(starts('blue')).toEqual(['moveTo', 0, 0]);
    expect(starts('red')).toEqual(['moveTo', 1000, 500]);
  });

  it('numbers every action except the ones without a spot', () => {
    const calls = draw({}, [...path, at(0.9, 0.9, { type: 'block', element: 'wall' })]);
    expect(calls.filter(([name]) => name === 'arc')).toHaveLength(3);
    expect(calls.filter(([name]) => name === 'fillText').map(([, text]) => text)).toEqual([
      '1',
      '2',
      '3',
    ]);
  });

  it('does not log while drawing', () => {
    const log = vi.spyOn(console, 'log');
    draw({});
    expect(log).not.toHaveBeenCalled();
  });
});
