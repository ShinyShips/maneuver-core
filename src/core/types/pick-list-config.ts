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

export interface PickListConfig {
  /** The few stats to show, by their key in the strategy columns. The main scoring stat comes first. */
  stats: string[];
  roles: PickListRole[];
}
