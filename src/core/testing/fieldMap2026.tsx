/**
 * The 2026 game, described only with a field map config.
 *
 * It proves the recorder isn't tied to one game: 2026 had zones, obstacles that lead from one zone
 * to another, several forms, and amounts. It's a test, so nobody ships it. If a change to
 * `src/core/field-map` breaks it, a real season would have broken too.
 */
import type {
  FieldElement,
  FieldMapConfig,
  PathWaypoint,
  WaypointDetailsProps,
} from '@/core/field-map';
import { lengthOf } from '@/core/field-map/replay';
import { useState } from 'react';

const Icon = () => null;
const place = (x: number, y: number, label: string, type: string, hotkey?: string) =>
  ({ x, y, label, type, hotkey, icon: Icon, input: 'place' }) satisfies FieldElement;
const tap = (x: number, y: number, label: string, type: string, hotkey?: string) =>
  ({ x, y, label, type, hotkey, icon: Icon, input: 'tap' }) satisfies FieldElement;

/** Trenches and bumps lead between two zones, whichever side the robot is on. */
const crossing = (x: number, y: number, label: string, hotkey: string, height?: number) =>
  ({
    ...tap(x, y, label, 'traversal', hotkey),
    height,
    moves: { alliance: 'neutral', neutral: 'alliance' },
  }) satisfies FieldElement;

const CROSSINGS = ['trench1', 'bump1', 'bump2', 'trench2'];

export const fieldMap2026: FieldMapConfig = {
  image: '2026-field.png',
  symmetry: 'rotate',
  actions: {
    score: { label: 'Scored', color: '#22c55e', total: true },
    pass: { label: 'Passed', color: '#9333ea', total: true },
    collect: { label: 'Collect', color: '#eab308' },
    climb: { label: 'Climb', color: '#a855f7' },
    traversal: { label: 'Cross', color: '#06b6d4' },
    foul: { label: 'Foul', color: '#ef4444' },
    defense: { label: 'Defense', color: '#22d3ee' },
    steal: { label: 'Steal', color: '#fb7185' },
  },
  elements: {
    hub: { ...place(0.31, 0.5, 'Score', 'score', 's'), details: true, actionType: 'fuelScored' },
    pass: { ...place(0.5, 0.5, 'Pass', 'pass', 'a'), details: true, actionType: 'fuelPassed' },
    pass_alliance: { ...place(0.17, 0.85, 'Pass', 'pass', 'a'), details: true },
    pass_opponent: { ...place(0.83, 0.5, 'Pass', 'pass', 'a'), details: true },
    depot: { ...tap(0.09, 0.29, 'Depot', 'collect', 'c'), actionType: 'depotCollect', amount: 8 },
    outpost: {
      ...tap(0.1, 0.87, 'Outpost', 'collect', 'g'),
      actionType: 'outpostCollect',
      amount: 8,
    },
    collect_alliance: { ...place(0.1, 0.7, 'Collect', 'collect', 'd'), amount: 8 },
    collect_neutral: { ...place(0.5, 0.7, 'Collect', 'collect', 'd'), amount: 8 },
    tower: { ...tap(0.1, 0.53, 'Climb', 'climb', 'f'), details: true, actionType: 'autoClimb' },
    opponent_foul: tap(0.6, 0.5, 'Foul', 'foul', 'v'),
    trench1: crossing(0.31, 0.13, 'Trench', '1'),
    bump1: crossing(0.31, 0.32, 'Bump', '2', 0.15),
    bump2: crossing(0.31, 0.68, 'Bump', '3', 0.15),
    trench2: crossing(0.31, 0.87, 'Trench', '4'),
    defense: {
      ...tap(0.5, 0.15, 'Defense', 'defense', 'd'),
      details: true,
      marker: false,
      showCount: true,
    },
    steal: { ...tap(0.83, 0.85, 'Steal', 'steal', 's'), marker: false, showCount: true },
  },
  startPoints: ['Left Trench', 'Left Bump', 'Hub', 'Right Bump', 'Right Trench'].map(
    (label, position) => ({
      x: 0.28,
      y: [0.13, 0.32, 0.5, 0.68, 0.87][position]!,
      position,
      label,
      hotkey: ['1', '2', 's', '3', '4'][position],
    })
  ),
  zones: {
    alliance: { label: 'Alliance', side: 'own', bounds: { xMin: 0, xMax: 0.309, yMin: 0, yMax: 1 } },
    neutral: { label: 'Neutral', bounds: { xMin: 0.309, xMax: 0.691, yMin: 0, yMax: 1 } },
    opponent: {
      label: 'Opponent',
      side: 'opponent',
      bounds: { xMin: 0.691, xMax: 1, yMin: 0, yMax: 1 },
    },
  },
  phases: {
    auto: {
      startZone: 'alliance',
      zoneChange: 'moves',
      durationMs: 20_000,
      elements: {
        alliance: [
          'hub',
          'depot',
          'outpost',
          'tower',
          'collect_alliance',
          'pass_alliance',
          ...CROSSINGS,
        ],
        neutral: ['pass', 'collect_neutral', 'opponent_foul', ...CROSSINGS],
      },
    },
    teleop: {
      startZone: null,
      zoneChange: 'tap',
      elements: {
        alliance: ['hub', 'tower', 'defense', 'pass_alliance'],
        neutral: ['pass', 'defense'],
        opponent: ['defense', 'pass_opponent', 'steal'],
      },
    },
  },
  // A long line means the robot was shooting while it drove.
  prepare: waypoint =>
    waypoint.type === 'score'
      ? {
          ...waypoint,
          data: {
            shotType: lengthOf(waypoint.pathPoints ?? []) >= 0.05 ? 'onTheMove' : 'stationary',
          },
        }
      : waypoint,
  getOptions: (scoutOptions, phase) => ({
    tapOnly: scoutOptions[`${phase}TapOnly`] === true,
    skipDetails: [
      ...(scoutOptions.disableHubFuelScoringPopup ? ['score'] : []),
      ...(scoutOptions.disablePassingPopup ? ['pass'] : []),
      ...(scoutOptions.disableDefensePopup ? ['defense'] : []),
    ],
    proceedAfterDuration: scoutOptions.autoAdvanceToTeleop === true,
  }),
  Details,
};

function Details(props: WaypointDetailsProps) {
  if (props.waypoint.type === 'climb') return <ClimbForm {...props} />;
  if (props.waypoint.type === 'defense') return <DefenseForm {...props} />;
  return <FuelForm {...props} />;
}

function FuelForm({ waypoint, onSave, onCancel }: WaypointDetailsProps) {
  const [amounts, setAmounts] = useState<number[]>([]);
  const amount = amounts.reduce((sum, value) => sum + value, 0);
  return (
    <div role="dialog" aria-label="Fuel">
      {[1, 3, 8, 25].map(value => (
        <button key={value} onClick={() => setAmounts([...amounts, value])}>
          +{value}
        </button>
      ))}
      <button onClick={() => setAmounts(amounts.slice(0, -1))}>Take back</button>
      <button onClick={() => onSave({ ...waypoint, amount, label: `+${amount}` })}>
        Save fuel
      </button>
      <button onClick={onCancel}>Cancel fuel</button>
    </div>
  );
}

function ClimbForm({ phase, waypoint, onSave }: WaypointDetailsProps) {
  const [data, setData] = useState<Record<string, unknown>>({});
  const save = (climbResult: string) => {
    const saved: PathWaypoint = {
      ...waypoint,
      label: `L${data.climbLevel ?? 1} ${climbResult}`,
      data: { ...data, climbResult },
    };
    // Only a climb that worked is worth points.
    if (climbResult === 'fail') delete saved.actionType;
    onSave(saved);
  };
  return (
    <div role="dialog" aria-label="Climb">
      {phase === 'teleop' &&
        [1, 2, 3].map(climbLevel => (
          <button key={climbLevel} onClick={() => setData({ ...data, climbLevel })}>
            Level {climbLevel}
          </button>
        ))}
      <button onClick={() => setData({ ...data, climbLocation: 'side' })}>Side</button>
      <label>
        Seconds left
        <input
          onChange={event =>
            setData({ ...data, climbStartTimeSecRemaining: Number(event.target.value) })
          }
        />
      </label>
      <button onClick={() => save('success')}>Climbed</button>
      <button onClick={() => save('fail')}>Failed</button>
    </div>
  );
}

function DefenseForm({ waypoint, onSave }: WaypointDetailsProps) {
  const [team, setTeam] = useState('');
  return (
    <div role="dialog" aria-label="Defense">
      <input aria-label="Team defended" onChange={event => setTeam(event.target.value)} />
      <button
        onClick={() =>
          onSave({
            ...waypoint,
            data: { defendedTeamNumber: Number(team), defenseEffectiveness: 'very' },
          })
        }
      >
        Very effective
      </button>
    </div>
  );
}
