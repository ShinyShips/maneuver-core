import { toScreen, type FieldView, type Point } from '@/core/field-map/coordinates';
import { PathCanvas } from '@/core/field-map/PathCanvas';
import { positionAt, toSegments } from '@/core/field-map/replay';
import type { FieldMapConfig } from '@/core/field-map/types';
import { ownProgress, useAutoPlayback, type AutoPlayback } from '@/core/lib/autoPlayback';
import { autoEnds, autoLength, type TeamAuto } from '@/core/lib/teamAutos';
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
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { StrategyRobot } from './StrategyRobot';

/** The canvas is always the field with Blue on the left. The page turns it, not the drawing. */
const FLAT = strategyView({});

/** A station's length along the wall, as a share of it. */
const STATION_LENGTH = 0.21;
/** How close to a path a tap has to be to mean the path, in pixels. */
const TAP_REACH = 14;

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
  config: FieldMapConfig;
  /** By slot. */
  autos: (TeamAuto | null)[];
  playback: AutoPlayback;
  onDraw: (drawing: string) => void;
  onMoveRobot: (slot: number, pose: RobotPose) => void;
  /** The slot whose team is being chosen. */
  openSlot?: number | null;
  /** Makes the player stations buttons that choose a team. Without it, they only show who is there. */
  onStationTap?: (slot: number) => void;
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
  config,
  autos,
  playback,
  onDraw,
  onMoveRobot,
  openSlot,
  onStationTap,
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

  // Paths belong to Autonomous. In the other phases, the picked autos only place the robots.
  const shownAutos = phase === 'autonomous' ? autos : autos.map(() => null);
  const [focused, setFocused] = useState<number | null>(null);
  const focusedSlot = focused !== null && shownAutos[focused] ? focused : null;

  /** The slot whose path was tapped. */
  const pathAt = (tap: Point): number | undefined => {
    const spot = toScreen(tap, view);
    const near = SLOTS.flatMap(slot => {
      const auto = shownAutos[slot];
      if (!auto || (focusedSlot !== null && slot !== focusedSlot)) return [];
      const runBy: FieldView = { ...view, alliance: allianceOf(slot), symmetry: config.symmetry };
      const distances = toSegments(auto.actions).flatMap(({ points: line }) =>
        line.slice(1).map((end, index) => {
          const [from, to] = [line[index]!, end].map(point => {
            const { x, y } = toScreen(point, runBy);
            return { x: (x - spot.x) * size.width, y: (y - spot.y) * size.height };
          }) as [Point, Point];
          return distanceToLine(from, to);
        })
      );
      return [{ slot, distance: Math.min(...distances) }];
    }).sort((a, b) => a.distance - b.distance)[0];
    return near && near.distance <= TAP_REACH ? near.slot : undefined;
  };

  const { points, handlers } = usePathDrawing({
    enabled: isReady,
    view,
    tapDistance: 2,
    minStep: 0.002,
    onDone(finished) {
      if (finished.length === 1 && !pen.erase) {
        // A tap on a path shows only that one, and the next tap shows them all again.
        const tapped = focusedSlot === null ? pathAt(finished[0]!) : undefined;
        if (focusedSlot !== null || tapped !== undefined) return setFocused(tapped ?? null);
      }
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
          {size.width > 0 && shownAutos.some(Boolean) && (
            <AutoPaths
              config={config}
              view={view}
              size={size}
              autos={shownAutos}
              focusedSlot={focusedSlot}
              playback={playback}
            />
          )}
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
                isOpen={openSlot === slot}
                onTap={onStationTap && (() => onStationTap(slot))}
              />
            ))}
          {size.width > 0 &&
            SLOTS.map(slot => {
              const team = plan.teams[slot];
              const auto = autos[slot];
              const ends = auto && autoEnds(auto, slot, config.symmetry);
              return (
                team && (
                  <PlayingRobot
                    key={`${phase}-${slot}`}
                    slot={slot}
                    team={team}
                    pose={poseIn(plan.phases, phase, slot, layout, ends)}
                    autos={shownAutos}
                    symmetry={config.symmetry}
                    playback={playback}
                    view={view}
                    field={size}
                    fieldRef={fieldRef}
                    isSelected={selected === slot}
                    onSelect={() => setSelected(slot)}
                    onMoveStart={playback.stop}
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

/** How far a line passes from the middle of the coordinates. */
function distanceToLine(from: Point, to: Point): number {
  const line = { x: to.x - from.x, y: to.y - from.y };
  const length = line.x ** 2 + line.y ** 2;
  const share = length
    ? Math.min(1, Math.max(0, -(from.x * line.x + from.y * line.y) / length))
    : 0;
  return Math.hypot(from.x + line.x * share, from.y + line.y * share);
}

const longestOf = (autos: (TeamAuto | null)[]) =>
  Math.max(0, ...autos.map(auto => (auto ? autoLength(auto) : 0)));

interface AutoPathsProps {
  config: FieldMapConfig;
  view: FieldView;
  size: { width: number; height: number };
  autos: (TeamAuto | null)[];
  focusedSlot: number | null;
  playback: AutoPlayback;
}

/** Follows the playback by itself, so that the rest of the field isn't drawn with every frame. */
function AutoPaths({ config, view, size, autos, focusedSlot, playback }: AutoPathsProps) {
  const { progress } = useAutoPlayback(playback);
  const longest = longestOf(autos);
  const shown = SLOTS.flatMap(slot => {
    const auto = autos[slot];
    if (!auto || (focusedSlot !== null && focusedSlot !== slot)) return [];
    return [{ auto, alliance: allianceOf(slot) }];
  });

  return (
    <PathCanvas
      config={config}
      view={{ ...view, symmetry: config.symmetry }}
      width={size.width}
      height={size.height}
      paths={[
        ...shown.map(({ auto, alliance }) => ({
          alliance,
          waypoints: auto.actions,
          opacity: progress > 0 ? 0.4 : 1,
        })),
        // The part that was already run.
        ...(progress > 0 ? shown : []).map(({ auto, alliance }) => ({
          alliance,
          waypoints: auto.actions,
          markers: false,
          progress: ownProgress(progress, autoLength(auto), longest),
        })),
      ]}
    />
  );
}

interface PlayingRobotProps extends ComponentProps<typeof StrategyRobot> {
  autos: (TeamAuto | null)[];
  symmetry: FieldMapConfig['symmetry'];
  playback: AutoPlayback;
}

/** A robot that runs its auto during playback. It keeps facing the same way. */
function PlayingRobot({ autos, symmetry, playback, ...robot }: PlayingRobotProps) {
  const { progress } = useAutoPlayback(playback);
  const auto = autos[robot.slot];
  const spot =
    auto && progress > 0
      ? positionAt(auto.actions, ownProgress(progress, autoLength(auto), longestOf(autos)))
      : undefined;
  const pose = spot
    ? { ...robot.pose, ...toScreen(spot, { alliance: allianceOf(robot.slot), symmetry }) }
    : robot.pose;
  return <StrategyRobot {...robot} pose={pose} />;
}

interface StationProps {
  slot: number;
  team: number | null;
  /** On the edge of the field, as it is shown. */
  spot: Point;
  isUpright: boolean;
  isOpen: boolean;
  onTap?: () => void;
}

/** Who stands where, outside the field. It stays put when the robots move. */
function Station({ slot, team, spot, isUpright, isOpen, onTap }: StationProps) {
  const isFirstEnd = (isUpright ? spot.y : spot.x) < 0.5;
  const depth = isUpright ? STATION_DEPTH.upright : STATION_DEPTH.flat;
  const along = `${((isUpright ? spot.x : spot.y) - STATION_LENGTH / 2) * 100}%`;
  const across = isFirstEnd ? -depth : '100%';
  const length = `${STATION_LENGTH * 100}%`;
  const Block = onTap ? 'button' : 'div';
  return (
    <div
      role={onTap ? undefined : 'img'}
      aria-label={
        onTap ? undefined : `${slotName(slot)} station: ${team ? `team ${team}` : 'no team'}`
      }
      className="@container absolute p-0.5"
      style={
        isUpright
          ? { left: along, top: across, width: length, height: depth }
          : { top: along, left: across, width: depth, height: length }
      }
    >
      <Block
        {...(onTap && {
          type: 'button',
          onClick: onTap,
          'data-team-slot': slot,
          'aria-haspopup': 'dialog',
          'aria-expanded': isOpen,
          'aria-label': team ? `${slotName(slot)}, team ${team}` : `Pick ${slotName(slot)}`,
        })}
        className={cn(
          'flex h-full w-full items-center justify-center rounded-md text-xs leading-none font-bold text-white',
          isUpright ? 'gap-1' : 'flex-col gap-1',
          allianceOf(slot) === 'red' ? 'bg-red-600' : 'bg-blue-600',
          !team && !onTap && 'opacity-50',
          onTap &&
            'outline-none focus-visible:ring-2 focus-visible:ring-ring aria-expanded:ring-2 aria-expanded:ring-foreground'
        )}
      >
        {/* On a small phone there is only room for the team. */}
        <span className={cn('font-normal', isUpright && team && '@max-[3.25rem]:hidden')}>
          {(slot % 3) + 1}
        </span>
        {team && <span className={cn(isUpright && '@max-[2.5rem]:text-[10px]')}>{team}</span>}
        {!team && onTap && <span>Pick</span>}
      </Block>
    </div>
  );
}
