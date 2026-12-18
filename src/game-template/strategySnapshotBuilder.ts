import { calculateTeamStats } from '@/game-template/calculations';
import type { ScoutingEntry } from '@/game-template/scoring';
import type { StrategySnapshotBuilder } from '@/core/lib/strategySnapshotCache';

export const buildYearlyStrategySnapshot: StrategySnapshotBuilder = entries =>
  calculateTeamStats(entries as ScoutingEntry[]);
