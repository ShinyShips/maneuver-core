/**
 * The field map for this season
 *
 * Used by Match Strategy's autos, and by the Auto and Teleop pages when `scoringInput` in
 * game-schema.ts is 'map'. This example fits the default field image, so it works right away.
 *
 * HOW TO CUSTOMIZE:
 * 1. Replace the field image. Blue's wall must be on the left.
 * 2. Put a button on each thing robots use. Positions and sizes are shares of the field, from 0 to
 *    1, seen from Blue's side. Red's side is worked out from `symmetry`.
 * 3. List which buttons show in each zone. A game without zones needs only one.
 * 4. Give a button `details: true` and write a `Details` form if saving it needs more than a tap,
 *    such as an amount.
 */
import type { FieldMapConfig } from '@/core/field-map';
import { strategyAnalysis } from '@/game-template/analysis';
import fieldImage from '@/game-template/assets/field.png';
import { ArrowUp, Package, Shield, Target } from 'lucide-react';

const { positionLabels = [] } = strategyAnalysis.getStartPositionConfig();

export const fieldMapConfig: FieldMapConfig = {
  image: fieldImage,
  symmetry: 'rotate',
  actions: {
    score: { label: 'Score', color: '#22c55e', total: true },
    collect: { label: 'Collect', color: '#eab308' },
    climb: { label: 'Climb', color: '#a855f7' },
  },
  elements: {
    goal: {
      x: 0.256,
      y: 0.5,
      width: 0.13,
      height: 0.3,
      label: 'Score',
      icon: Target,
      iconClassName: 'text-green-500',
      type: 'score',
      input: 'place',
      actionType: 'action1',
      hotkey: 's',
    },
    stationLeft: {
      x: 0.05,
      y: 0.12,
      label: 'Collect',
      icon: Package,
      iconClassName: 'text-yellow-400',
      type: 'collect',
      input: 'tap',
      hotkey: 'c',
    },
    stationRight: {
      x: 0.05,
      y: 0.88,
      label: 'Collect',
      icon: Package,
      iconClassName: 'text-yellow-400',
      type: 'collect',
      input: 'tap',
      hotkey: 'v',
    },
    climb: {
      x: 0.5,
      y: 0.235,
      width: 0.066,
      height: 0.45,
      label: 'Climb',
      icon: ArrowUp,
      iconClassName: 'text-purple-400',
      type: 'climb',
      input: 'tap',
      hotkey: 'f',
    },
    // Core asks who the robot is defending. Over the other alliance's goal, where it happens.
    defense: {
      x: 0.744,
      y: 0.5,
      width: 0.13,
      height: 0.3,
      label: 'Defense',
      icon: Shield,
      iconClassName: 'text-cyan-400',
      type: 'defense',
      input: 'defense',
    },
  },
  startPoints: [0.1, 0.3, 0.5, 0.7, 0.9].map((y, position) => ({
    x: 0.42,
    y,
    position,
    label: positionLabels[position] ?? `Position ${position}`,
    hotkey: String(position + 1),
  })),
  zones: {
    field: { label: 'Field', bounds: { xMin: 0, xMax: 1, yMin: 0, yMax: 1 } },
  },
  phases: {
    auto: {
      elements: { field: ['goal', 'stationLeft', 'stationRight'] },
      startZone: 'field',
      zoneChange: 'moves',
      durationMs: 15_000,
    },
    teleop: {
      elements: { field: ['goal', 'stationLeft', 'stationRight', 'climb', 'defense'] },
      startZone: 'field',
      zoneChange: 'moves',
    },
  },
};
