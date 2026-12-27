import type { Point } from './coordinates';
import type { PathWaypoint } from './types';

export interface PathSegment {
  points: Point[];
  /** Set when the scout drew this line for an action. Otherwise it only joins two spots. */
  drawnFor?: PathWaypoint;
}

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

export const lengthOf = (points: Point[]): number =>
  points.reduce((sum, point, index) => sum + (index ? distance(points[index - 1]!, point) : 0), 0);

export const totalLength = (segments: PathSegment[]): number =>
  segments.reduce((sum, { points }) => sum + lengthOf(points), 0);

/** The lines that make up a path. With `connected` false, only the drawn ones. */
export function toSegments(waypoints: PathWaypoint[], connected = true): PathSegment[] {
  return waypoints.flatMap((waypoint, index): PathSegment[] => {
    const drawn = waypoint.pathPoints?.length ? waypoint.pathPoints : undefined;
    const own = drawn ? [{ points: drawn, drawnFor: waypoint }] : [];
    const previous = waypoints[index - 1];
    if (!connected || !previous) return own;
    const from = previous.pathPoints?.at(-1) ?? previous.position;
    return [{ points: [from, drawn?.[0] ?? waypoint.position] }, ...own];
  });
}

/** Walks along the path. Returns the part already covered, ending exactly where the robot is. */
export function cutSegments(segments: PathSegment[], progress: number): PathSegment[] {
  let left = totalLength(segments) * Math.min(1, Math.max(0, progress));
  const covered: PathSegment[] = [];
  for (const segment of segments) {
    if (left <= 0) break;
    const points = [segment.points[0]!];
    for (let index = 1; index < segment.points.length && left > 0; index += 1) {
      const from = segment.points[index - 1]!;
      const to = segment.points[index]!;
      const length = distance(from, to);
      const share = length > left ? left / length : 1;
      points.push({ x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share });
      left -= length;
    }
    covered.push({ ...segment, points });
  }
  return covered;
}

/** Where the robot is, from 0 (its start) to 1 (the end of its path). */
export function positionAt(waypoints: PathWaypoint[], progress: number): Point | undefined {
  const covered = cutSegments(toSegments(waypoints), progress);
  return covered.at(-1)?.points.at(-1) ?? waypoints[0]?.position;
}
