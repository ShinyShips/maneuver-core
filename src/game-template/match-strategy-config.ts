/**
 * Match Strategy Page Configuration
 * 
 * Defines the structure and display of team statistics on the Match Strategy page.
 * This configuration makes the page year-agnostic by allowing customization of:
 * - Which stats to display in each phase (overall, auto, teleop, endgame)
 * - Stat labels and formatting
 * - Which numbers each stat source shows
 *
 * Core adds matches scouted, breakdowns and no-shows to every team's card.
 */

import type { MatchStrategyConfig } from '@/core/types/match-strategy';

/**
 * Match Strategy Page Configuration
 * 
 * Customize this for each game year to display relevant stats.
 */
export const matchStrategyConfig: MatchStrategyConfig = {
    phases: [
        {
            id: 'overall',
            label: 'Overall',
            gridCols: 3,
            stats: [
                {
                    key: 'overall.avgGamePiece1',
                    label: 'Game Piece 1',  // Customize per year (e.g., "Coral", "Cargo", "Cones")
                    format: 'number',
                    decimals: 1
                },
                {
                    key: 'overall.avgGamePiece2',
                    label: 'Game Piece 2',  // Customize per year (e.g., "Algae", "Hatch Panels", "Cubes")
                    format: 'number',
                    decimals: 1
                },
                {
                    key: 'overall.avgTotalPoints',
                    label: 'Avg Points',
                    format: 'number',
                    decimals: 1
                }
            ]
        },
        {
            id: 'auto',
            label: 'Auto',
            gridCols: 2,
            stats: [
                {
                    key: 'auto.avgGamePiece1',
                    label: 'Game Piece 1',
                    format: 'number',
                    decimals: 1
                },
                {
                    key: 'auto.avgGamePiece2',
                    label: 'Game Piece 2',
                    format: 'number',
                    decimals: 1
                }
            ]
        },
        {
            id: 'teleop',
            label: 'Teleop',
            gridCols: 2,
            stats: [
                {
                    key: 'teleop.avgGamePiece1',
                    label: 'Game Piece 1',
                    format: 'number',
                    decimals: 1
                },
                {
                    key: 'teleop.avgGamePiece2',
                    label: 'Game Piece 2',
                    format: 'number',
                    decimals: 1
                }
            ]
        },
        {
            id: 'endgame',
            label: 'Endgame',
            gridCols: 5,
            stats: [
                {
                    key: 'endgame.option1Rate',
                    label: 'Option 1',  // Customize per year
                    format: 'percent',
                    decimals: 0
                },
                {
                    key: 'endgame.option2Rate',
                    label: 'Option 2',  // Customize per year
                    format: 'percent',
                    decimals: 0
                },
                {
                    key: 'endgame.option3Rate',
                    label: 'Option 3',  // Customize per year (or hide if not applicable)
                    format: 'percent',
                    decimals: 0
                },
                {
                    key: 'endgame.toggle1Rate',
                    label: 'Toggle 1',  // Customize per year (or hide if not applicable)
                    format: 'percent',
                    decimals: 0
                },
                {
                    key: 'endgame.toggle2Rate',
                    label: 'Toggle 2',  // Customize per year (or hide if not applicable)
                    format: 'percent',
                    decimals: 0
                }
            ]
        }
    ],
    // The points compared at the top of the page, for each stat source.
    sources: {
        scouted: {
            totals: {
                overall: 'overall.avgTotalPoints',
                auto: 'auto.avgPoints',
                teleop: 'teleop.avgPoints',
                endgame: 'endgame.avgPoints'
            }
        },
        // The names below are the ones match13 and Statbotics send. Add `stats` to a source to
        // show more on the team cards, such as a game piece from Statbotics.
        xp: { totals: { overall: 'xp', auto: 'xAuto', teleop: 'xTele', endgame: 'xEnd' } },
        epa: {
            totals: {
                overall: 'total_points',
                auto: 'auto_points',
                teleop: 'teleop_points',
                endgame: 'endgame_points'
            }
        },
        opr: { totals: { overall: 'opr' } }
    },
    fieldLayout: {
        BLUE_ALLIANCE_X_POSITION: 0.03, // Left edge
        RED_ALLIANCE_X_POSITION: 0.97,  // Right edge
        TEAM_POSITION_TOP_Y: 0.275,
        TEAM_POSITION_MIDDLE_Y: 0.505,
        TEAM_POSITION_BOTTOM_Y: 0.735,
    }
};

/**
 * Helper function to get a stat value from TeamStats object using a key path
 * Example: getStatValue(stats, "overall.avgGamePiece1") => stats.overall.avgGamePiece1
 */
export function getStatValue(stats: any, keyPath: string): number | undefined {
    const keys = keyPath.split('.');
    let value = stats;

    for (const key of keys) {
        if (value === null || value === undefined) return undefined;
        value = value[key];
    }

    return typeof value === 'number' ? value : undefined;
}

/**
 * Format a stat value for display
 */
export function formatStatValue(
    value: number | undefined,
    format: 'number' | 'percent' = 'number',
    decimals: number = 1
): string {
    if (value === undefined || value === null) return '-';

    const rounded = Number(value.toFixed(decimals));

    if (format === 'percent') {
        return `${rounded}%`;
    }

    return rounded.toString();
}
