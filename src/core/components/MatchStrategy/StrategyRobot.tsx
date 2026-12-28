import {
  clampTo,
  roundPoint,
  toField,
  toScreen,
  type FieldView,
  type Point,
} from '@/core/field-map/coordinates';
import {
  allianceOf,
  normalizeRotation,
  slotName,
  viewRotation,
  type RobotPose,
} from '@/core/lib/matchPlan';
import { ALLIANCE_COLORS, FRONT_SIZE, ROBOT_SIZE } from '@/core/lib/strategyImage';
import { cn } from '@/core/lib/utils';
import { RotateCw } from 'lucide-react';
import { useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';

/** Large enough for a finger on any screen. */
const MIN_SIZE = 44;
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

interface StrategyRobotProps {
  slot: number;
  team: number;
  pose: RobotPose;
  view: FieldView;
  field: { width: number; height: number };
  fieldRef: RefObject<HTMLElement>;
  isSelected: boolean;
  onSelect: () => void;
  /** Called when a drag, turn or key press starts to change it. */
  onMoveStart: () => void;
  /** Called once when a drag or a key press ends. */
  onMove: (pose: RobotPose) => void;
}

/** A robot that can be dragged, turned by its handle, and moved with the keyboard. */
export function StrategyRobot({
  slot,
  team,
  pose,
  view,
  field,
  fieldRef,
  isSelected,
  onSelect,
  onMoveStart,
  onMove,
}: StrategyRobotProps) {
  const [draft, setDraft] = useState<RobotPose | null>(null);
  const drag = useRef<{ id: number; kind: 'move' | 'turn'; offset: Point } | null>(null);
  const color = ALLIANCE_COLORS[allianceOf(slot)];
  const shown = draft ?? pose;
  const size = Math.max(MIN_SIZE, Math.max(field.width, field.height) * ROBOT_SIZE);

  const onScreen = (spot: Point): Point => {
    const edge = { x: size / 2 / field.width, y: size / 2 / field.height };
    return clampTo(spot, { xMin: edge.x, xMax: 1 - edge.x, yMin: edge.y, yMax: 1 - edge.y });
  };
  const place = (spot: Point): Point => roundPoint(toField(onScreen(spot), view));
  const center = onScreen(toScreen(shown, view));
  const angle = ((shown.rotation + viewRotation(view)) * Math.PI) / 180;

  const change = (next: RobotPose) => {
    if (!draft) onMoveStart();
    setDraft(next);
  };

  const commit = () => {
    if (draft) onMove(draft);
    setDraft(null);
  };

  /** Where the finger is, from the top left of the field in pixels. */
  const pointer = (event: PointerEvent): Point => {
    const box = fieldRef.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  };

  const dragHandlers = (kind: 'move' | 'turn') => ({
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (drag.current || event.button !== 0) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      const { x, y } = pointer(event);
      const offset = { x: x - center.x * field.width, y: y - center.y * field.height };
      drag.current = { id: event.pointerId, kind, offset };
      onSelect();
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      if (drag.current?.id !== event.pointerId) return;
      const { x, y } = pointer(event);
      if (drag.current.kind === 'move') {
        const { offset } = drag.current;
        const spot = { x: (x - offset.x) / field.width, y: (y - offset.y) / field.height };
        const next = { ...shown, ...place(spot) };
        // A finger that rests on the robot hasn't moved it.
        if (draft || next.x !== pose.x || next.y !== pose.y) change(next);
        return;
      }
      const turned = Math.atan2(x - center.x * field.width, center.y * field.height - y);
      const degrees = (turned * 180) / Math.PI - viewRotation(view);
      change({ ...shown, rotation: normalizeRotation(Math.round(degrees / 5) * 5) });
    },
    onPointerUp(event: PointerEvent<HTMLElement>) {
      if (drag.current?.id !== event.pointerId) return;
      drag.current = null;
      commit();
    },
    onPointerCancel() {
      drag.current = null;
      setDraft(null);
    },
  });

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const arrow = ARROWS[event.key];
    const turn = { '[': -15, ']': 15 }[event.key];
    if (!arrow && !turn) return;
    event.preventDefault();
    if (turn) {
      change({ ...shown, rotation: normalizeRotation(shown.rotation + turn) });
    } else if (arrow) {
      const step = field.width * (event.shiftKey ? 0.05 : 0.01);
      const spot = {
        x: center.x + (arrow[0] * step) / field.width,
        y: center.y + (arrow[1] * step) / field.height,
      };
      change({ ...shown, ...place(spot) });
    }
  };

  return (
    <div
      className={cn('absolute', isSelected ? 'z-20' : 'z-10')}
      style={{
        left: center.x * field.width - size / 2,
        top: center.y * field.height - size / 2,
        width: size,
        height: size,
      }}
    >
      <div
        className="absolute inset-0"
        style={{ transform: `rotate(${shown.rotation + viewRotation(view)}deg)` }}
      >
        {isSelected && (
          <div
            data-testid="turn-handle"
            title="Turn robot"
            className="absolute bottom-full left-1/2 grid size-11 -translate-x-1/2 cursor-grab touch-none place-items-center"
            {...dragHandlers('turn')}
          >
            <span className="absolute -bottom-1 h-3 w-0.5 bg-white" />
            <span className="grid size-7 place-items-center rounded-full bg-white text-black shadow-md">
              <RotateCw className="size-4" />
            </span>
          </div>
        )}
        <button
          type="button"
          aria-label={`${slotName(slot)}, team ${team}. Arrow keys move it, [ and ] turn it.`}
          aria-pressed={isSelected}
          className={cn(
            'absolute inset-0 cursor-grab touch-none rounded-md border-4 bg-zinc-900 shadow-md outline-none',
            isSelected && 'ring-2 ring-white',
            'focus-visible:ring-2 focus-visible:ring-white'
          )}
          // The thick side is the front.
          style={{ borderColor: color, borderTopWidth: size * FRONT_SIZE }}
          onFocus={onSelect}
          onKeyDown={handleKeyDown}
          onKeyUp={commit}
          onBlur={commit}
          {...dragHandlers('move')}
        />
      </div>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 grid place-items-center font-bold text-white"
        style={{
          fontSize: size * (team > 9999 ? 0.24 : 0.28),
          // Away from the thick side, so that it doesn't touch the number.
          transform: `translate(${-Math.sin(angle) * size * 0.04}px, ${Math.cos(angle) * size * 0.04}px)`,
        }}
      >
        {team}
      </span>
    </div>
  );
}
