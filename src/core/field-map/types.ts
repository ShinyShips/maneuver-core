import type { ComponentType } from 'react';
import type { Bounds, Point } from './coordinates';

export type FieldMapPhase = 'auto' | 'teleop';

/** One thing the robot did. A list of these is a path. */
export interface PathWaypoint {
  id: string;
  /** A key in `config.actions`, or 'start'. */
  type: string;
  /** The button that was pressed: a key in `config.elements`. */
  element?: string;
  position: Point;
  /** Only when the scout drew a line. */
  pathPoints?: Point[];
  timestamp: number;
  /** Only on 'start'. */
  startPosition?: number;
  /** A key in the season's `actions`, for counting. */
  actionType?: string;
  /** How many to count. One if missing. */
  amount?: number;
  /** Shown on the map, such as "8". */
  label?: string;
  /** Anything else the season records. */
  data?: Record<string, unknown>;
}

export interface FieldElement extends Point {
  label: string;
  icon: ComponentType<{ className?: string }>;
  iconClassName?: string;
  /** A key in `config.actions`. */
  type: string;
  /**
   * 'tap' saves right away. 'place' asks the scout to tap or draw where it happened. 'defense' opens
   * core's own form, which asks who the robot is defending. It only shows in teleop.
   */
  input: 'tap' | 'place' | 'defense';
  /** Share of the field, like the position. Small ones still get a size that is easy to tap. */
  width?: number;
  height?: number;
  /** Open `config.Details` before saving. */
  details?: boolean;
  actionType?: string;
  amount?: number;
  /** The zone the robot is in, and the zone this takes it to. */
  moves?: Record<string, string>;
  hotkey?: string;
  /** Show how often this type was recorded on the button. */
  showCount?: boolean;
  /** Set to false for actions where the spot means nothing. */
  marker?: boolean;
}

export interface FieldZone {
  label: string;
  bounds: Bounds;
  /** Whose zone it is, for its color. */
  side?: 'own' | 'opponent';
}

export interface FieldMapPhaseConfig {
  /** The buttons to show in each zone. */
  elements: Record<string, string[]>;
  /** Null makes the scout pick a zone first. */
  startZone: string | null;
  /** 'moves': the zone follows the robot's actions. 'tap': the scout taps the zone. */
  zoneChange: 'moves' | 'tap';
  /** Counts down from the start position and then highlights the next page. */
  durationMs?: number;
}

export interface StartPoint extends Point {
  /** Saved as the start position. */
  position: number;
  label: string;
  hotkey?: string;
}

export interface RecorderOptions {
  /** Record spots only, never lines. */
  tapOnly?: boolean;
  /** Types to save without opening `Details`. */
  skipDetails?: string[];
  /** Go to the next page when `durationMs` is over. */
  proceedAfterDuration?: boolean;
}

export interface RecorderMatch {
  matchNumber?: string | number;
  matchType?: 'qm' | 'sf' | 'f';
  teamNumber?: string | number;
}

export interface WaypointDetailsProps {
  phase: FieldMapPhase;
  alliance: 'red' | 'blue';
  match: RecorderMatch;
  waypoint: PathWaypoint;
  /** Call with `amount`, `label` and `data` filled in. */
  onSave: (waypoint: PathWaypoint) => void;
  onCancel: () => void;
}

/** Everything about the field that changes with the game. */
export interface FieldMapConfig {
  image: string;
  symmetry: 'rotate' | 'mirror';
  /** `total` adds up the amounts in the header. */
  actions: Record<string, { label: string; color: string; total?: boolean }>;
  elements: Record<string, FieldElement>;
  startPoints: StartPoint[];
  zones: Record<string, FieldZone>;
  phases: Record<FieldMapPhase, FieldMapPhaseConfig>;
  /** The season's form for actions with `details`. */
  Details?: ComponentType<WaypointDetailsProps>;
  /** Add to a waypoint before it's saved, or before `Details` opens. */
  prepare?: (waypoint: PathWaypoint) => PathWaypoint;
  /** Turn the scout's own options into recorder options. */
  getOptions?: (scoutOptions: Record<string, unknown>, phase: FieldMapPhase) => RecorderOptions;
}
