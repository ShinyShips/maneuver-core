import { toScreen, type FieldView, type Point } from './coordinates';
import { cutSegments, toSegments } from './replay';
import type { FieldMapConfig, PathWaypoint } from './types';

const ALLIANCE_COLORS = { red: '#ef4444', blue: '#3b82f6' };
const OTHER_COLOR = '#888888';

export interface DrawPathOptions {
  waypoints: PathWaypoint[];
  config: Pick<FieldMapConfig, 'actions' | 'elements'>;
  view: FieldView;
  width: number;
  height: number;
  /** Join the actions with lines. Turn off when only drawn lines mean something. */
  connected?: boolean;
  /** Draw only the first part of the path, from 0 to 1. */
  progress?: number;
  markers?: boolean;
  /** From 0 to 1. Solid if missing. */
  opacity?: number;
}

export const colorOf = (config: Pick<FieldMapConfig, 'actions'>, type: string): string =>
  config.actions[type]?.color ?? OTHER_COLOR;

/** Draws one robot's path. Used on screen and in exported images. */
export function drawPath(
  ctx: CanvasRenderingContext2D,
  {
    waypoints,
    config,
    view,
    width,
    height,
    connected = true,
    progress,
    markers = true,
    opacity = 1,
  }: DrawPathOptions
): void {
  const scale = width / 1000;
  const place = (point: Point) => {
    const { x, y } = toScreen(point, view);
    return { x: x * width, y: y * height };
  };
  const segments = toSegments(waypoints, connected);
  const lineWidth = Math.max(2, 4 * scale);

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const { points, drawnFor } of progress === undefined
    ? segments
    : cutSegments(segments, progress)) {
    ctx.beginPath();
    points.map(place).forEach(({ x, y }, index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (drawnFor) {
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = lineWidth + Math.max(1, 1.5 * scale);
      ctx.stroke();
    }
    ctx.strokeStyle = drawnFor ? colorOf(config, drawnFor.type) : ALLIANCE_COLORS[view.alliance];
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }

  if (markers) {
    waypoints
      .filter(({ element }) => !element || config.elements[element]?.marker !== false)
      .forEach((waypoint, index) => {
        drawMarker(ctx, place(waypoint.position), scale, {
          color: colorOf(config, waypoint.type),
          text: String(index + 1),
          label: waypoint.label,
        });
      });
  }
  ctx.restore();
}

function drawMarker(
  ctx: CanvasRenderingContext2D,
  { x, y }: Point,
  scale: number,
  { color, text, label }: { color: string; text: string; label?: string }
): void {
  const radius = Math.max(8, 12 * scale);
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, 2 * scale);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.max(8, 11 * scale)}px sans-serif`;
  ctx.fillText(text, x, y);

  if (!label) return;
  const size = Math.max(8, 10 * scale);
  ctx.font = `bold ${size}px sans-serif`;
  const boxWidth = ctx.measureText(label).width + size;
  const boxHeight = size * 1.5;
  // Keep the label on the canvas when the marker is near the top.
  const above = y - radius - boxHeight;
  const middle = above > 0 ? above + boxHeight / 2 - 2 : y + radius + boxHeight / 2 + 2;
  ctx.fillStyle = color;
  ctx.fillRect(x - boxWidth / 2, middle - boxHeight / 2, boxWidth, boxHeight);
  ctx.strokeRect(x - boxWidth / 2, middle - boxHeight / 2, boxWidth, boxHeight);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, x, middle);
}
