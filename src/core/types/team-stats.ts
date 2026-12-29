/**
 * Shared TeamStats type used across all pages (Strategy Overview, Match Strategy, etc.)
 * This is the output of the centralized calculateTeamStats function.
 */

import type { DefenseRecord } from "@/core/lib/defense";

export interface TeamStats {
    // Basic info
    teamNumber: number;
    eventKey: string;
    /** Matches the robot played. Leaves out no-shows. */
    matchCount: number;
    /** Matches in which the robot broke down at least once. */
    brokeDownCount?: number;
    /** Matches the robot never appeared for. */
    noShowCount?: number;
    /** Who it defended, and how that went. Core adds this, so the season's code doesn't have to. */
    defended?: DefenseRecord[];

    // Aggregate scores
    totalPoints: number;
    autoPoints: number;
    teleopPoints: number;
    endgamePoints: number;

    // Overall phase stats
    overall: {
        avgTotalPoints: number;
        totalPiecesScored: number;
        avgGamePiece1: number;  // Generic: could be coral, notes, cargo, etc.
        avgGamePiece2: number;  // Generic: could be algae, cones, etc.
    };

    // Autonomous phase stats
    auto: {
        avgPoints: number;
        avgGamePiece1: number;
        avgGamePiece2: number;
        mobilityRate: number;  // Percentage
        startPositions: Array<{ position: string; percentage: number }>;
    };

    // Teleop phase stats
    teleop: {
        avgPoints: number;
        avgGamePiece1: number;
        avgGamePiece2: number;
    };

    // Endgame phase stats
    endgame: {
        avgPoints: number;
        climbRate: number;      // Generic climb success rate
        parkRate: number;       // Percentage
        // Game-specific climb types (optional)
        shallowClimbRate?: number;
        deepClimbRate?: number;
    };

    // Raw values for box plots and distribution charts
    rawValues?: {
        totalPoints: number[];
        autoPoints: number[];
        teleopPoints: number[];
        endgamePoints: number[];
        [key: string]: number[];  // Allow additional raw value arrays
    };

    // Allow additional game-specific fields
    [key: string]: any;
}

/**
 * TeamStats with ID for use in data tables
 */
export interface TeamStatsWithId extends TeamStats {
    id: string;  // Usually same as teamNumber
}
