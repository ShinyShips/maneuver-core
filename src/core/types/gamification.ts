/**
 * Core Gamification Types
 */

/**
 * Scout profile for gamification system
 * Tracks prediction accuracy, stakes, and achievements
 */
export interface Scout {
    /** Scout's name (primary key - matches nav-user sidebar) */
    name: string;

    /** Total stakes including bonuses from achievements */
    stakes: number;

    /** Stakes earned only from predictions (excludes achievement bonuses) */
    stakesFromPredictions: number;

    /** Total number of match predictions made */
    totalPredictions: number;

    /** Number of correct predictions */
    correctPredictions: number;

    /** Current consecutive correct predictions */
    currentStreak: number;

    /** Best streak ever achieved */
    longestStreak: number;

    /** Number of substantive match comments submitted */
    detailedCommentsCount: number;

    /** Unix timestamp when scout profile was created */
    createdAt: number;

    /** Unix timestamp of last profile update */
    lastUpdated: number;
}

/**
 * Match prediction for gamification system
 * Scouts predict match winners before matches occur
 */
export interface MatchPrediction {
    /** Unique prediction ID */
    id: string;

    /** Scout who made this prediction */
    scoutName: string;

    /** Event key (e.g., "2025mrcmp") */
    eventKey: string;

    /** Match number. For a semifinal, which semifinal it is. */
    matchNumber: number;

    /** Which match, such as "sf3m1". Missing for a qualification match saved by an older version. */
    matchKey?: string;

    /** The scout chose No Prediction afterwards. Kept, so that sync can't bring the choice back. */
    withdrawn?: boolean;

    /** Predicted winning alliance */
    predictedWinner: 'red' | 'blue';

    /** Actual winning alliance (set after match completes) */
    actualWinner?: 'red' | 'blue' | 'tie';

    /** Was the prediction correct? */
    isCorrect?: boolean;

    /** Stakes awarded for this prediction */
    pointsAwarded?: number;

    /** Unix timestamp when prediction was made */
    timestamp: number;

    /** Has this been verified against actual results? */
    verified: boolean;
}

/** Tells Qual 3, Semi 3 and Final 3 apart. */
export const predictionMatchKey = (
    prediction: Pick<MatchPrediction, 'matchNumber' | 'matchKey'>
): string => prediction.matchKey ?? `qm${prediction.matchNumber}`;

/** A Scout achievement persisted as part of the durable Scout profile. */
export interface ScoutAchievement {
    id: string;
    achievementId: string;
    scoutName: string;
    unlockedAt: number;
    progress?: number;
}

/**
 * Leaderboard entry for displaying scout rankings
 */
export interface LeaderboardEntry {
    rank: number;
    scout: Scout;
    recentChange?: number; // Change in rank since last update
}

/**
 * Leaderboard data structure
 */
export interface Leaderboard {
    entries: LeaderboardEntry[];
    lastUpdated: number;
    season: string;
}
