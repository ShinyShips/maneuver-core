/** The tabs of the Teams view. 'overall' is the whole match. */
export const STAT_PHASES = ['overall', 'auto', 'teleop', 'endgame'] as const;
export type StatPhase = (typeof STAT_PHASES)[number];

/** Where the numbers on the Match Strategy page come from. */
export const STAT_SOURCES = {
  xp: 'xP',
  epa: 'EPA',
  opr: 'OPR',
  scouted: 'Scouted',
} as const;
export type StatSource = keyof typeof STAT_SOURCES;

export interface MatchStrategyStatConfig {
  /** Path to the number in the source's data, such as "overall.avgGamePiece1". */
  key: string;
  label: string;
  format?: 'number' | 'percent';
  /** One if missing. */
  decimals?: number;
}

export interface MatchStrategyPhaseConfig {
  id: StatPhase;
  label: string;
  /** Shown on each team's card when the source is Scouted. */
  stats: MatchStrategyStatConfig[];
  /** Three if missing. */
  gridCols?: number;
}

export interface StatSourceConfig {
  /** Path to a team's points in each phase. Leave out phases the source can't split. */
  totals: Partial<Record<StatPhase, string>>;
  /** Shown on each team's card. The points from `totals` if missing. */
  stats?: Partial<Record<StatPhase, MatchStrategyStatConfig[]>>;
}

/** What a season chooses to show on the Match Strategy page. */
export interface MatchStrategyConfig {
  phases: MatchStrategyPhaseConfig[];
  /** Leave a source out to hide it. */
  sources: Partial<Record<StatSource, StatSourceConfig>>;
  /** Where robots start, as shares of a field with Blue on the left. */
  fieldLayout?: {
    BLUE_ALLIANCE_X_POSITION: number;
    RED_ALLIANCE_X_POSITION: number;
    TEAM_POSITION_TOP_Y: number;
    TEAM_POSITION_MIDDLE_Y: number;
    TEAM_POSITION_BOTTOM_Y: number;
  };
}
