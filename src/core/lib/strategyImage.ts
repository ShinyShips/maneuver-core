import { drawPath } from '@/core/field-map/drawPath';
import type { FieldMapConfig } from '@/core/field-map/types';
import {
  allianceOf,
  PHASE_LABELS,
  poseIn,
  SLOTS,
  stationSpot,
  STRATEGY_PHASES,
  type FieldLayout,
  type MatchPlan,
  type StrategyPhase,
} from './matchPlan';
import { autoEnds, type TeamAuto } from './teamAutos';

/** Drawings are kept at this width, whatever the size of the screen they were made on. */
export const DRAWING_WIDTH = 1600;

export const ALLIANCE_COLORS = { red: '#ef4444', blue: '#3b82f6' };

/** A robot's side as a share of the field's length, on screen and in images. */
export const ROBOT_SIZE = 0.055;
/** The thick side that marks the front, as a share of the robot. */
export const FRONT_SIZE = 0.15;

export function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The image could not be loaded.'));
    image.src = source;
  });
}

interface ExportOptions {
  plan: MatchPlan;
  phases?: readonly StrategyPhase[];
  fieldImage: string;
  layout: FieldLayout;
  config: FieldMapConfig;
  /** By slot. */
  autos: (TeamAuto | null)[];
}

/** One image with the field, drawing and robots of each phase, always with Blue on the left. */
export async function createStrategyImage({
  plan,
  phases = STRATEGY_PHASES,
  fieldImage,
  layout,
  config,
  autos,
}: ExportOptions): Promise<Blob> {
  const field = await loadImage(fieldImage);
  // A drawing that can't be read leaves its phase without one, instead of stopping the export.
  const drawings = await Promise.all(
    phases.map(phase => {
      const { drawing } = plan.phases[phase];
      return drawing ? loadImage(drawing).catch(() => null) : null;
    })
  );

  const width = DRAWING_WIDTH;
  const height = Math.round((width * field.naturalHeight) / field.naturalWidth);
  const header = 90;
  /** Room at each end for the player stations. */
  const end = 110;
  const label = 60;
  const canvas = document.createElement('canvas');
  canvas.width = width + 2 * end;
  canvas.height = header + phases.length * (label + height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser could not create the image.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = 'middle';
  const write = (
    text: string,
    x: number,
    y: number,
    align: CanvasTextAlign,
    color = '#000000',
    size = 34
  ) => {
    ctx.font = `bold ${size}px sans-serif`;
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  };
  const teamsOf = (alliance: 'red' | 'blue') =>
    SLOTS.filter(slot => allianceOf(slot) === alliance && plan.teams[slot])
      .map(slot => plan.teams[slot])
      .join(', ');
  write(`Blue: ${teamsOf('blue')}`, 20, header / 2, 'left', '#1d4ed8');
  write(`Red: ${teamsOf('red')}`, canvas.width - 20, header / 2, 'right', '#b91c1c');
  if (plan.matchNumber.trim())
    write(`Match ${plan.matchNumber.trim()}`, canvas.width / 2, header / 2, 'center');

  phases.forEach((phase, index) => {
    const top = header + index * (label + height) + label;
    write(PHASE_LABELS[phase], canvas.width / 2, top - label / 2, 'center');
    // The field image can be see-through, and lines are drawn to stand out on this color.
    ctx.fillStyle = '#475569';
    ctx.fillRect(end, top, width, height);
    ctx.drawImage(field, end, top, width, height);
    const drawing = drawings[index];
    if (drawing) ctx.drawImage(drawing, end, top, width, height);
    if (phase === 'autonomous') {
      ctx.save();
      ctx.translate(end, top);
      for (const slot of SLOTS) {
        const auto = autos[slot];
        if (!auto) continue;
        const view = { alliance: allianceOf(slot), symmetry: config.symmetry };
        drawPath(ctx, { waypoints: auto.actions, config, view, width, height });
      }
      ctx.restore();
    }
    for (const slot of SLOTS) {
      const team = plan.teams[slot];
      if (!team) continue;
      const station = stationSpot(slot, layout);
      const stationHeight = height * 0.21;
      const stationTop = top + station.y * height - stationHeight / 2;
      const stationLeft = station.x === 0 ? 0 : end + width;
      ctx.fillStyle = ALLIANCE_COLORS[allianceOf(slot)];
      ctx.fillRect(stationLeft + 4, stationTop, end - 8, stationHeight);
      const middle = stationLeft + end / 2;
      write(String((slot % 3) + 1), middle, stationTop + stationHeight * 0.32, 'center', '#ffffff');
      write(String(team), middle, stationTop + stationHeight * 0.68, 'center', '#ffffff', 30);
      const { x, y, rotation } = poseIn(
        plan.phases,
        phase,
        slot,
        layout,
        autos[slot] && autoEnds(autos[slot], slot, config.symmetry)
      );
      drawRobot(ctx, end + x * width, top + y * height, rotation, allianceOf(slot), String(team));
    }
  });

  return new Promise((resolve, reject) =>
    canvas.toBlob(
      blob => (blob ? resolve(blob) : reject(new Error('This browser could not save the image.'))),
      'image/png'
    )
  );
}

function drawRobot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rotation: number,
  alliance: 'red' | 'blue',
  team: string
): void {
  const size = DRAWING_WIDTH * ROBOT_SIZE;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.fillStyle = '#18181b';
  ctx.fillRect(-size / 2, -size / 2, size, size);
  ctx.strokeStyle = ALLIANCE_COLORS[alliance];
  ctx.lineWidth = 6;
  ctx.strokeRect(-size / 2, -size / 2, size, size);
  // The front of the robot.
  ctx.fillStyle = ALLIANCE_COLORS[alliance];
  ctx.fillRect(-size / 2, -size / 2, size, size * FRONT_SIZE);
  ctx.restore();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(size * (team.length > 4 ? 0.25 : 0.3))}px sans-serif`;
  // Away from the thick side, so that it doesn't touch the number.
  const angle = (rotation * Math.PI) / 180;
  ctx.fillText(team, x - Math.sin(angle) * size * 0.04, y + Math.cos(angle) * size * 0.04);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Some browsers read the file after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
