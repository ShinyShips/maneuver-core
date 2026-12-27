import { toScreen, type FieldView, type Point } from '@/core/field-map/coordinates';
import { useFieldSize } from '@/core/field-map/useFieldSize';
import { usePathDrawing } from '@/core/field-map/usePathDrawing';
import {
  allianceOf,
  drawStrokes,
  poseIn,
  slotName,
  SLOTS,
  stationSpot,
  strategyView,
  viewRotation,
  type FieldLayout,
  type MatchPlan,
  type RobotPose,
  type Stroke,
  type StrategyPhase,
} from '@/core/lib/matchPlan';
import { STATION_DEPTH } from '@/core/lib/fieldLayout';
import { DRAWING_WIDTH, loadImage } from '@/core/lib/strategyImage';
import { cn } from '@/core/lib/utils';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StrategyRobot } from './StrategyRobot';

/** The canvas is always the field with Blue on the left. The page turns it, not the drawing. */
const FLAT = strategyView({});

/** A station's length along the wall, as a share of it. */
const STATION_LENGTH = 0.21;

export type Pen = Pick<Stroke, 'color' | 'width' | 'erase'>;

interface StrategyFieldProps {
  fieldImage: string;
  aspectRatio: number;
  /** Called with the image's own shape once it has loaded. */
  onAspectRatio: (aspectRatio: number) => void;
  layout: FieldLayout;
  plan: MatchPlan;
  phase: StrategyPhase;
  pen: Pen;
  isRotated: boolean;
  /** Stands the field on end, for a phone held upright. */
  isUpright: boolean;
  onDraw: (drawing: string) => void;
  onMoveRobot: (slot: number, pose: RobotPose) => void;
}

/** The field with one phase's drawing and robots, as large as the space allows. */
export function StrategyField({
  fieldImage,
  aspectRatio,
  onAspectRatio,
  layout,
  plan,
  phase,
  pen,
  isRotated,
  isUpright,
  onDraw,
  onMoveRobot,
}: StrategyFieldProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const size = useFieldSize(containerRef, isUpright ? 1 / aspectRatio : aspectRatio, true);
  const view: FieldView = strategyView({ rotated: isRotated, upright: isUpright });
  const canvasHeight = Math.round(DRAWING_WIDTH / aspectRatio);

  const { drawing } = plan.phases[phase];
  /** What is on the canvas under the line being drawn. */
  const [base, setBase] = useState<{
    drawing: string | null;
    image: CanvasImageSource | null;
  }>({ drawing: null, image: null });
  // Drawing on a phase that is still loading would replace what it had.
  const isReady = base.drawing === drawing;

  useEffect(() => {
    if (isReady) return;
    let isCurrent = true;
    const show = (image: CanvasImageSource | null) => {
      if (isCurrent) setBase({ drawing, image });
    };
    if (drawing === null) show(null);
    else
      loadImage(drawing).then(show, () => {
        // A damaged drawing can't be shown, but a new one can take its place.
        show(null);
      });
    return () => {
      isCurrent = false;
    };
  }, [drawing, isReady]);

  const paint = (strokes: Stroke[]) => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, DRAWING_WIDTH, canvasHeight);
    if (base.image) ctx.drawImage(base.image, 0, 0, DRAWING_WIDTH, canvasHeight);
    drawStrokes(ctx, strokes, FLAT, DRAWING_WIDTH, canvasHeight);
  };

  const { points, handlers } = usePathDrawing({
    enabled: isReady,
    view,
    tapDistance: 2,
    minStep: 0.002,
    onDone(finished) {
      const canvas = canvasRef.current;
      if (!canvas) return;
      paint([{ ...pen, points: finished }]);
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext('2d')?.drawImage(canvas, 0, 0);
      const next = canvas.toDataURL('image/png');
      setBase({ drawing: next, image: copy });
      onDraw(next);
    },
  });

  // Before the browser paints, so that a finished line never flickers.
  useLayoutEffect(() => {
    paint(points.length ? [{ ...pen, points }] : []);
  });

  return (
    <div className="relative h-full min-h-0 w-full min-w-0 flex-1">
      <div
        ref={containerRef}
        className="absolute grid place-items-center"
        style={{ inset: isUpright ? `${STATION_DEPTH.upright}px 0` : `0 ${STATION_DEPTH.flat}px` }}
      >
        <div
          ref={fieldRef}
          data-testid="strategy-field"
          className="relative select-none"
          style={size.width ? size : { width: '100%', aspectRatio }}
        >
          <div className="absolute inset-0 overflow-hidden rounded-lg border bg-slate-300 dark:bg-slate-600">
            <div
              className="absolute top-1/2 left-1/2"
              style={{
                width: isUpright ? size.height : size.width,
                height: isUpright ? size.width : size.height,
                transform: `translate(-50%, -50%) rotate(${viewRotation(view)}deg)`,
              }}
            >
              <img
                src={fieldImage}
                alt=""
                draggable={false}
                onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
                  if (naturalWidth && naturalHeight) onAspectRatio(naturalWidth / naturalHeight);
                }}
                className="absolute inset-0 h-full w-full"
              />
              <canvas
                ref={canvasRef}
                aria-hidden
                width={DRAWING_WIDTH}
                height={canvasHeight}
                className="absolute inset-0 h-full w-full"
              />
            </div>
          </div>
          <div
            data-testid="strategy-surface"
            className={cn('absolute inset-0 touch-none', isReady && 'cursor-crosshair')}
            {...handlers}
            onPointerDown={event => {
              setSelected(null);
              handlers.onPointerDown(event);
            }}
          />
          {size.width > 0 &&
            SLOTS.map(slot => (
              <Station
                key={slot}
                slot={slot}
                team={plan.teams[slot] ?? null}
                spot={toScreen(stationSpot(slot, layout), view)}
                isUpright={isUpright}
              />
            ))}
          {size.width > 0 &&
            SLOTS.map(slot => {
              const team = plan.teams[slot];
              return (
                team && (
                  <StrategyRobot
                    key={`${phase}-${slot}`}
                    slot={slot}
                    team={team}
                    pose={poseIn(plan.phases, phase, slot, layout)}
                    view={view}
                    field={size}
                    fieldRef={fieldRef}
                    isSelected={selected === slot}
                    onSelect={() => setSelected(slot)}
                    onMove={pose => onMoveRobot(slot, pose)}
                  />
                )
              );
            })}
        </div>
      </div>
    </div>
  );
}

interface StationProps {
  slot: number;
  team: number | null;
  /** On the edge of the field, as it is shown. */
  spot: Point;
  isUpright: boolean;
}

/** Who stands where, outside the field. It stays put when the robots move. */
function Station({ slot, team, spot, isUpright }: StationProps) {
  const isFirstEnd = (isUpright ? spot.y : spot.x) < 0.5;
  const depth = isUpright ? STATION_DEPTH.upright : STATION_DEPTH.flat;
  const along = `${((isUpright ? spot.x : spot.y) - STATION_LENGTH / 2) * 100}%`;
  const across = isFirstEnd ? -depth : '100%';
  const length = `${STATION_LENGTH * 100}%`;
  return (
    <div
      role="img"
      aria-label={`${slotName(slot)} station: ${team ? `team ${team}` : 'no team'}`}
      className="absolute p-0.5"
      style={
        isUpright
          ? { left: along, top: across, width: length, height: depth }
          : { top: along, left: across, width: depth, height: length }
      }
    >
      <div
        className={cn(
          'flex h-full items-center justify-center rounded-md text-xs leading-none font-bold text-white',
          isUpright ? 'gap-1' : 'flex-col gap-1',
          allianceOf(slot) === 'red' ? 'bg-red-600' : 'bg-blue-600',
          !team && 'opacity-50'
        )}
      >
        <span className="font-normal">{(slot % 3) + 1}</span>
        {team && <span>{team}</span>}
      </div>
    </div>
  );
}
