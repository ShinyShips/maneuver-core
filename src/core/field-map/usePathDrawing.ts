import { useRef, useState, type PointerEvent } from 'react';
import {
  clampTo,
  roundPoint,
  toField,
  type Bounds,
  type FieldView,
  type Point,
} from './coordinates';

interface PathDrawingOptions {
  enabled: boolean;
  view: FieldView;
  /** Lines stay inside this area. */
  bounds?: Bounds;
  tapOnly?: boolean;
  /** A finger that moved less than this, in pixels, tapped. */
  tapDistance?: number;
  /** Points closer together than this share of the field add size but no detail. */
  minStep?: number;
  /** One point for a tap, or every point of a line. */
  onDone: (points: Point[]) => void;
}

/** Turns one touch on the field into a tapped spot or a drawn line. */
export function usePathDrawing({
  enabled,
  view,
  bounds,
  tapOnly,
  tapDistance = 10,
  minStep = 0.005,
  onDone,
}: PathDrawingOptions) {
  const [points, setPoints] = useState<Point[]>([]);
  const touch = useRef<{
    id: number;
    x: number;
    y: number;
    moved: boolean;
    points: Point[];
  } | null>(null);

  const toPoint = (event: PointerEvent<HTMLElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    const point = toField(
      {
        x: (event.clientX - box.left) / (box.width || 1),
        y: (event.clientY - box.top) / (box.height || 1),
      },
      view
    );
    return roundPoint(clampTo(point, bounds ?? { xMin: 0, xMax: 1, yMin: 0, yMax: 1 }));
  };

  const cancel = () => {
    touch.current = null;
    setPoints([]);
  };

  return {
    points,
    cancel,
    handlers: {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        // A second finger or a right click doesn't start another line.
        if (!enabled || touch.current || event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        touch.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          moved: false,
          points: [toPoint(event)],
        };
        setPoints(touch.current.points);
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        const current = touch.current;
        if (!current || current.id !== event.pointerId || tapOnly) return;
        current.moved ||=
          Math.hypot(event.clientX - current.x, event.clientY - current.y) >= tapDistance;
        const point = toPoint(event);
        const last = current.points.at(-1)!;
        if (!current.moved || Math.hypot(point.x - last.x, point.y - last.y) < minStep) return;
        current.points = [...current.points, point];
        setPoints(current.points);
      },
      onPointerUp(event: PointerEvent<HTMLElement>) {
        const current = touch.current;
        if (!current || current.id !== event.pointerId) return;
        cancel();
        if (!current.moved) return onDone(current.points.slice(0, 1));
        // End exactly where the finger lifted, even if that is a very short step.
        const end = toPoint(event);
        const last = current.points.at(-1)!;
        onDone(end.x === last.x && end.y === last.y ? current.points : [...current.points, end]);
      },
      onPointerCancel: cancel,
    },
  };
}
