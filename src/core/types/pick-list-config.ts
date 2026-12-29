import type { TeamStats } from '@/core/types/team-stats';

/** What a role list can be for, such as Defense. */
export interface PickListRole {
  /** Saved with each list, so don't change it during a season. */
  key: string;
  label: string;
  /**
   * What Look up shows first when this role is needed: a stat's key, or 'defense' for the teams each
   * robot has defended.
   */
  first: string;
}

/** What scouts saw of one robot defending another, over a whole event. */
export interface DefenseRecord {
  defender: number;
  target: number;
  /** How many times. It can be more than the results add up to, if some weren't rated. */
  times: number;
  very: number;
  somewhat: number;
  not: number;
}

export interface PickListConfig {
  /** The few stats to show, by their key in the strategy columns. The main scoring stat comes first. */
  stats: string[];
  roles: PickListRole[];
  /** Leave this out if scouts don't record who a robot defended. */
  getDefenseRecords?: (teams: TeamStats[]) => DefenseRecord[];
}
