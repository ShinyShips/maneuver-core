import { useEffect, useRef } from 'react';
import { boundsToScreen, toScreen, type Bounds, type FieldView, type Point } from './coordinates';
import { drawPath, type DrawPathOptions } from './drawPath';

export interface CanvasPath extends Pick<
  DrawPathOptions,
  'waypoints' | 'connected' | 'progress' | 'markers' | 'opacity'
> {
  alliance: 'red' | 'blue';
}

interface PathCanvasProps {
  config: DrawPathOptions['config'];
  view: FieldView;
  width: number;
  height: number;
  paths: CanvasPath[];
  /** The line being drawn right now. */
  drawing?: { points: Point[]; color: string };
  /** Outlines where the scout can draw. */
  area?: { bounds: Bounds; color: string };
}

/** Draws paths over the field image. It never takes touches. */
export function PathCanvas({ config, view, width, height, paths, drawing, area }: PathCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !width || !height) return;
    // Sharp lines on phones and tablets, which use several pixels per point.
    const density = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(density, density);

    if (area) {
      const { xMin, xMax, yMin, yMax } = boundsToScreen(area.bounds, view);
      const box = [
        xMin * width,
        yMin * height,
        (xMax - xMin) * width,
        (yMax - yMin) * height,
      ] as const;
      ctx.globalAlpha = 0.1;
      ctx.fillStyle = area.color;
      ctx.fillRect(...box);
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = area.color;
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 4]);
      ctx.strokeRect(...box);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    for (const { alliance, ...path } of paths) {
      drawPath(ctx, { ...path, config, view: { ...view, alliance }, width, height });
    }

    if (drawing && drawing.points.length > 1) {
      ctx.beginPath();
      drawing.points.forEach((point, index) => {
        const { x, y } = toScreen(point, view);
        if (index) ctx.lineTo(x * width, y * height);
        else ctx.moveTo(x * width, y * height);
      });
      ctx.strokeStyle = drawing.color;
      ctx.lineWidth = Math.max(3, width / 250);
      ctx.setLineDash([6, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  });

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="absolute inset-0 h-full w-full pointer-events-none"
    />
  );
}
