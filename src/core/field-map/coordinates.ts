/** A spot on the field from 0 to 1. Saved points are always seen from Blue's side. */
export type Point = { x: number; y: number };

export interface FieldView {
  alliance: 'red' | 'blue';
  /** How Red's half matches Blue's: turned around the centre, or reflected across the middle. */
  symmetry: 'rotate' | 'mirror';
  /** The user's Rotate button. */
  rotated?: boolean;
  /** The field stands on end with Red at the top, for a phone held upright. */
  upright?: boolean;
}

const turn = (p: Point): Point => ({ x: 1 - p.x, y: 1 - p.y });

const forAlliance = (p: Point, view: FieldView): Point => {
  if (view.alliance === 'blue') return p;
  return view.symmetry === 'rotate' ? turn(p) : { x: 1 - p.x, y: p.y };
};

/** Saved point to a spot on the screen. */
export function toScreen(p: Point, view: FieldView): Point {
  const own = forAlliance(p, view);
  const shown = view.rotated ? turn(own) : own;
  return view.upright ? { x: shown.y, y: 1 - shown.x } : shown;
}

/** Spot on the screen to a saved point. The exact reverse of `toScreen`. */
export function toField(s: Point, view: FieldView): Point {
  const flat = view.upright ? { x: 1 - s.y, y: s.x } : s;
  return forAlliance(view.rotated ? turn(flat) : flat, view);
}

export interface Bounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

/** Where a saved area appears on the screen. */
export function boundsToScreen(bounds: Bounds, view: FieldView): Bounds {
  const a = toScreen({ x: bounds.xMin, y: bounds.yMin }, view);
  const b = toScreen({ x: bounds.xMax, y: bounds.yMax }, view);
  return {
    xMin: Math.min(a.x, b.x),
    xMax: Math.max(a.x, b.x),
    yMin: Math.min(a.y, b.y),
    yMax: Math.max(a.y, b.y),
  };
}

export const clampTo = (p: Point, { xMin, xMax, yMin, yMax }: Bounds): Point => ({
  x: Math.min(xMax, Math.max(xMin, p.x)),
  y: Math.min(yMax, Math.max(yMin, p.y)),
});

/** About 2 cm on a real field, which keeps saved matches small. */
export const roundPoint = (p: Point): Point => ({
  x: Math.round(p.x * 1000) / 1000,
  y: Math.round(p.y * 1000) / 1000,
});
