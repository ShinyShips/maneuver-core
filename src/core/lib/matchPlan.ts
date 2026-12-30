import type { FieldView, Point } from '@/core/field-map/coordinates';
import { toScreen } from '@/core/field-map/coordinates';

export const STRATEGY_PHASES = ['autonomous', 'teleop', 'endgame'] as const;
export type StrategyPhase = (typeof STRATEGY_PHASES)[number];

export const PHASE_LABELS: Record<StrategyPhase, string> = {
  autonomous: 'Autonomous',
  teleop: 'Teleop',
  endgame: 'Endgame',
};

/** Slots 0 to 2 are Red and 3 to 5 are Blue. */
export const SLOTS = [0, 1, 2, 3, 4, 5] as const;
export const allianceOf = (slot: number): 'red' | 'blue' => (slot < 3 ? 'red' : 'blue');
export const slotName = (slot: number): string => `${slot < 3 ? 'Red' : 'Blue'} ${(slot % 3) + 1}`;

/** The pen or eraser line being drawn, as shares of the field. It then becomes part of the image. */
export interface Stroke {
  points: Point[];
  color: string;
  width: number;
  erase?: boolean;
}

export interface RobotPose extends Point {
  /** Clockwise, as seen on a field with Blue on the left. */
  rotation: number;
}

/** Which auto a robot runs. Only counts while its team is still in that slot. */
export interface AutoPick {
  team: number;
  source: 'scouted' | 'reported';
  id: string;
}

export interface PhasePlan {
  /** The drawing as a PNG, always with Blue on the left. Null if nothing is drawn. */
  drawing: string | null;
  /** Only robots that were moved in this phase. */
  poses: Partial<Record<number, RobotPose>>;
  /** By slot. Only used in Autonomous. */
  autos: Partial<Record<number, AutoPick>>;
}

/** The one plan used to explain the next match. It stays until someone clears it. */
export interface MatchPlan {
  matchNumber: string;
  teams: (number | null)[];
  phases: Record<StrategyPhase, PhasePlan>;
}

const STORAGE_KEY = 'matchPlan';
/** Each phase's drawing has its own key, the same one earlier versions used. */
const drawingKey = (phase: StrategyPhase) => `fieldStrategy_${phase}`;

const emptyPhase = (): PhasePlan => ({ drawing: null, poses: {}, autos: {} });
export const emptyPhases = (): MatchPlan['phases'] => ({
  autonomous: emptyPhase(),
  teleop: emptyPhase(),
  endgame: emptyPhase(),
});
export const emptyPlan = (): MatchPlan => ({
  matchNumber: '',
  teams: SLOTS.map(() => null),
  phases: emptyPhases(),
});

export function loadMatchPlan(): MatchPlan {
  const plan = emptyPlan();
  for (const phase of STRATEGY_PHASES) {
    const drawing = localStorage.getItem(drawingKey(phase));
    if (drawing?.startsWith('data:image/')) plan.phases[phase].drawing = drawing;
  }
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (typeof saved?.matchNumber === 'string') plan.matchNumber = saved.matchNumber;
    if (Array.isArray(saved?.teams)) {
      plan.teams = SLOTS.map(slot =>
        Number(saved.teams[slot]) > 0 ? Number(saved.teams[slot]) : null
      );
    }
    for (const phase of STRATEGY_PHASES) {
      const poses = saved?.poses?.[phase];
      if (poses && typeof poses === 'object') plan.phases[phase].poses = poses;
    }
    if (saved?.autos && typeof saved.autos === 'object') plan.phases.autonomous.autos = saved.autos;
  } catch {
    // Damaged data. The drawings don't depend on it, so keep them.
  }
  return plan;
}

/** Throws if the browser's storage is full. */
export function saveMatchPlan({ matchNumber, teams, phases }: MatchPlan): void {
  const poses = Object.fromEntries(STRATEGY_PHASES.map(phase => [phase, phases[phase].poses]));
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ matchNumber, teams, poses, autos: phases.autonomous.autos })
  );
  for (const phase of STRATEGY_PHASES) {
    const { drawing } = phases[phase];
    const key = drawingKey(phase);
    if (drawing === null) localStorage.removeItem(key);
    // Images are large, so write only the one that changed.
    else if (localStorage.getItem(key) !== drawing) localStorage.setItem(key, drawing);
  }
}

export const MATCH_PLAN_KEYS: readonly string[] = [STORAGE_KEY, ...STRATEGY_PHASES.map(drawingKey)];

/** False if the page was only opened, which saves an empty plan. */
export const hasMatchPlan = (): boolean =>
  JSON.stringify(loadMatchPlan()) !== JSON.stringify(emptyPlan());

export const clearMatchPlan = (): void =>
  MATCH_PLAN_KEYS.forEach(key => localStorage.removeItem(key));

export interface FieldLayout {
  BLUE_ALLIANCE_X_POSITION: number;
  RED_ALLIANCE_X_POSITION: number;
  TEAM_POSITION_TOP_Y: number;
  TEAM_POSITION_MIDDLE_Y: number;
  TEAM_POSITION_BOTTOM_Y: number;
}

export const DEFAULT_LAYOUT: FieldLayout = {
  BLUE_ALLIANCE_X_POSITION: 0.03,
  RED_ALLIANCE_X_POSITION: 0.97,
  TEAM_POSITION_TOP_Y: 0.275,
  TEAM_POSITION_MIDDLE_Y: 0.505,
  TEAM_POSITION_BOTTOM_Y: 0.735,
};

/** Where a slot's player station is, on the wall at its alliance's end of the field. */
export function stationSpot(slot: number, layout: FieldLayout): Point {
  const rows = [
    layout.TEAM_POSITION_TOP_Y,
    layout.TEAM_POSITION_MIDDLE_Y,
    layout.TEAM_POSITION_BOTTOM_Y,
  ];
  // Red looks at the field from the other side, so its first station is at the bottom.
  return allianceOf(slot) === 'blue' ? { x: 0, y: rows[slot - 3]! } : { x: 1, y: rows[2 - slot]! };
}

/** In front of its own station, facing the field. */
function startingPose(slot: number, layout: FieldLayout): RobotPose {
  const { y } = stationSpot(slot, layout);
  return allianceOf(slot) === 'blue'
    ? { x: layout.BLUE_ALLIANCE_X_POSITION, y, rotation: 90 }
    : { x: layout.RED_ALLIANCE_X_POSITION, y, rotation: 270 };
}

/** The picked auto, unless the slot has another team by now. */
export const pickedAuto = (plan: MatchPlan, slot: number): AutoPick | null => {
  const pick = plan.phases.autonomous.autos[slot];
  return pick && pick.team === plan.teams[slot] ? pick : null;
};

/** Where a picked auto starts and ends, on a field with Blue on the left. */
export interface AutoEnds {
  start: Point;
  end: Point;
}

/**
 * Where a robot is. A phase it wasn't moved in starts from the one before. With an auto, it starts
 * Autonomous where the auto starts, and Teleop where the auto ends.
 */
export function poseIn(
  phases: MatchPlan['phases'],
  phase: StrategyPhase,
  slot: number,
  layout: FieldLayout,
  auto?: AutoEnds | null
): RobotPose {
  const { rotation } = startingPose(slot, layout);
  for (let index = STRATEGY_PHASES.indexOf(phase); index >= 0; index -= 1) {
    const pose = phases[STRATEGY_PHASES[index]!].poses[slot];
    if (pose) return pose;
    if (auto && index === 1) return { ...auto.end, rotation };
    if (auto && index === 0) return { ...auto.start, rotation };
  }
  return startingPose(slot, layout);
}

export const normalizeRotation = (degrees: number): number =>
  ((Math.round(degrees) % 360) + 360) % 360;

/** How far the screen turned the field, so robots turn with it. */
export const viewRotation = (view: Pick<FieldView, 'rotated' | 'upright'>): number =>
  (view.rotated ? 180 : 0) - (view.upright ? 90 : 0);

/** Robots and drawings are saved where they are on the field, not from one alliance's side. */
export const strategyView = (view: Pick<FieldView, 'rotated' | 'upright'>): FieldView => ({
  ...view,
  alliance: 'blue',
  symmetry: 'rotate',
});

/** Draws the pen lines on a canvas of their own, so erasing can't touch the field. */
export function drawStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: Stroke[],
  view: FieldView,
  width: number,
  height: number
): void {
  // The field's length on this screen, so a pen looks the same whichever way the field stands.
  const length = view.upright ? height : width;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const { points, color, width: penWidth, erase } of strokes) {
    if (!points.length) continue;
    ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    ctx.strokeStyle = erase ? '#000' : color;
    ctx.lineWidth = Math.max(1, penWidth * length);
    const spots = points.map(point => {
      const { x, y } = toScreen(point, view);
      return { x: x * width, y: y * height };
    });
    const [first, ...rest] = spots;
    ctx.beginPath();
    ctx.moveTo(first!.x, first!.y);
    // A tap leaves a dot. Curves run through the middle of each step, which hides the corners.
    if (!rest.length) ctx.lineTo(first!.x, first!.y);
    rest.forEach((spot, index) => {
      const next = rest[index + 1];
      if (next) ctx.quadraticCurveTo(spot.x, spot.y, (spot.x + next.x) / 2, (spot.y + next.y) / 2);
      else ctx.lineTo(spot.x, spot.y);
    });
    ctx.stroke();
  }
  ctx.restore();
}
