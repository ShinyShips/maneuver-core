import { FrameworkShell, type FrameworkShellGameBindings } from '@/core/app/frameworkShell';
import { configureStrategySnapshotBuilder } from '@/core/lib/strategySnapshotCache';
import { configureScoutProfileSyncPort } from '@/core/sync';
import { strategyAnalysis } from '@/game-template/analysis';
import {
  GameSpecificQuestions,
  GameSpecificScoutOptions,
  StatusToggles,
} from '@/game-template/components';
import { scoringCalculations, type ScoutingEntry } from '@/game-template/scoring';
import { createScoutProfileSyncAdapter } from '@/game-template/gamification';
import { buildYearlyStrategySnapshot } from '@/game-template/strategySnapshotBuilder';
import { gameDataTransformation } from '@/game-template/transformation';
import logo from '@/assets/Maneuver Wordmark Vertical.png';

configureStrategySnapshotBuilder(buildYearlyStrategySnapshot);
configureScoutProfileSyncPort(createScoutProfileSyncAdapter());

const gameBindings = {
  config: {
    year: 2025,
    gameName: 'Template Game',
    scoring: { auto: {}, teleop: {}, endgame: {} },
  },
  scoring: scoringCalculations,
  validation: {
    getDataCategories: () => [],
    calculateAllianceStats: () => ({}),
    calculateAllianceScore: () => ({ auto: 0, teleop: 0, endgame: 0, total: 0 }),
    validateMatch: async () => ({
      matchKey: '',
      matchNumber: 0,
      eventKey: '',
      status: 'pending' as const,
      confidence: 'low' as const,
      redAlliance: {
        alliance: 'red' as const,
        status: 'pending' as const,
        confidence: 'low' as const,
        dataComplete: false,
        teams: [],
        scoutNames: [],
        missingTeams: [],
        discrepancies: [],
        scoreDelta: 0,
      },
      blueAlliance: {
        alliance: 'blue' as const,
        status: 'pending' as const,
        confidence: 'low' as const,
        dataComplete: false,
        teams: [],
        scoutNames: [],
        missingTeams: [],
        discrepancies: [],
        scoreDelta: 0,
      },
      totalDiscrepancies: 0,
      criticalDiscrepancies: 0,
      warningDiscrepancies: 0,
      flaggedForReview: false,
      requiresReScout: false,
      validatedAt: 0,
    }),
    getDefaultConfig: () => ({
      thresholds: {
        critical: 25,
        warning: 15,
        minor: 5,
        criticalAbsolute: 5,
        warningAbsolute: 3,
        minorAbsolute: 1,
      },
    }),
  },
  analysis: strategyAnalysis,
  transformation: gameDataTransformation,
  ui: {
    GameStartScreen: () => null,
    AutoScoringScreen: () => null,
    TeleopScoringScreen: () => null,
    StatusToggles,
    PitScoutingQuestions: GameSpecificQuestions,
    ScoutOptionsContent: GameSpecificScoutOptions,
  },
} as FrameworkShellGameBindings<ScoutingEntry>;

function App() {
  return <FrameworkShell gameBindings={gameBindings} logo={logo} />;
}

export default App;
