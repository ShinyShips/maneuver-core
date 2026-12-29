/**
 * submitMatch - Shared match submission logic
 *
 * This utility can be called from any page that needs to submit match data.
 * It handles data transformation, database saving, and cleanup.
 */

import { db, saveScoutingEntry } from '@/core/db/database';
import { captureRescout } from '@/core/sync/remoteSyncDocumentStatus';
import { isSubstantiveComment } from '@/core/lib/commentValidation';
import { downTotals, endMatch, loadDownPeriods } from '@/core/lib/brokenDown';
import { loadDefense } from '@/core/lib/defense';
import { buildMatchKey, type MatchType } from '@/core/lib/matchKeys';
import { clearScoutingLocalStorage } from '@/core/lib/utils';
import { toast } from 'sonner';
import type { DataTransformation } from '@/types';

interface MatchInputs {
  eventKey: string;
  matchNumber: string;
  matchType: MatchType;
  selectTeam: string;
  alliance: 'red' | 'blue';
  scoutName: string;
  startPosition?: boolean[];
  /** Made-up teams, to try the pages out. Nothing is saved. */
  isPractice?: boolean;
}

interface SubmitOptions {
  /** Match inputs from navigation state */
  inputs: MatchInputs;
  /** Game-specific data transformation */
  transformation: DataTransformation;
  /** Optional comment */
  comment?: string;
  /**
   * Optional framework hook for no-show submissions when a robot never
   * appears for the match. The core template exposes this from the Auto
   * scoring page, and yearly implementations can keep or customize that UI
   * without changing persistence behavior.
   */
  noShow?: boolean;
  /** Scouting an old match again, which leaves the scout's own match number alone */
  isRescout?: boolean;
  /** Callback on successful submission */
  onSuccess?: () => void;
  /** Callback on error */
  onError?: (error: Error) => void;
}

/**
 * Get action array from localStorage
 */
function getActionsFromLocalStorage(phase: string): unknown[] {
  const saved = localStorage.getItem(`${phase}StateStack`);
  return saved ? JSON.parse(saved) : [];
}

/**
 * Get robot status from localStorage
 */
function getRobotStatusFromLocalStorage(phase: string): Record<string, unknown> {
  const saved = localStorage.getItem(`${phase}RobotStatus`);
  return saved ? JSON.parse(saved) : {};
}

function advanceStoredMatchNumber(submittedMatchNumber: string): void {
  const parsedSubmittedMatchNumber = Number.parseInt(submittedMatchNumber, 10);
  const storedMatchNumber = Number.parseInt(localStorage.getItem('currentMatchNumber') || '1', 10);
  const currentMatchNumber =
    Number.isFinite(parsedSubmittedMatchNumber) && parsedSubmittedMatchNumber > 0
      ? parsedSubmittedMatchNumber
      : Number.isFinite(storedMatchNumber) && storedMatchNumber > 0
        ? storedMatchNumber
        : 1;

  localStorage.setItem('currentMatchNumber', String(currentMatchNumber + 1));
}

/**
 * Submit match data to database
 *
 * This function:
 * 1. Retrieves all action/status data from localStorage
 * 2. Transforms actions to counter fields using game transformation
 * 3. Saves the entry to IndexedDB
 * 4. Clears localStorage and increments match number
 *
 * @param options.noShow - If true, submits a minimal entry with noShow flag and skips data collection
 */
export async function submitMatchData({
  inputs,
  transformation,
  comment = '',
  noShow = false,
  isRescout = false,
  onSuccess,
  onError,
}: SubmitOptions): Promise<boolean> {
  const maybeRecordCommentAchievement = async (existingComment?: unknown) => {
    const hasScoutName = typeof inputs.scoutName === 'string' && inputs.scoutName.trim().length > 0;
    const hasSubstantiveComment = typeof comment === 'string' && isSubstantiveComment(comment);
    const existingWasSubstantive =
      typeof existingComment === 'string' && isSubstantiveComment(existingComment);

    if (!hasScoutName || !hasSubstantiveComment || existingWasSubstantive) {
      return;
    }

    const { recordMatchCommentForAchievements } = await import('@/core/lib/scoutGamificationUtils');
    await recordMatchCommentForAchievements(inputs.scoutName, comment);
  };

  if (inputs.isPractice) {
    clearScoutingLocalStorage();
    toast.success('Practice match finished. Nothing was saved.');
    onSuccess?.();
    return true;
  }

  try {
    const matchKey = buildMatchKey(inputs.matchType || 'qm', inputs.matchNumber);
    const numericMatch = parseInt(inputs.matchNumber) || 0;
    const entryId = `${inputs.eventKey}::${matchKey}::${inputs.selectTeam}::${inputs.alliance}`;
    const rescout = captureRescout(entryId);
    const existingEntry = await db.scoutingData.get(entryId);

    // For no-show, skip data collection and submit minimal entry
    if (noShow) {
      const entry: Record<string, unknown> = {
        id: entryId,
        scoutName: inputs.scoutName || '',
        teamNumber: parseInt(inputs.selectTeam) || 0,
        matchNumber: numericMatch,
        eventKey: inputs.eventKey,
        matchKey: matchKey,
        allianceColor: inputs.alliance,
        timestamp: Date.now(),
        noShow: true,
        comments: comment || 'No Show - Robot did not appear for this match',
        gameData: {
          auto: { startPosition: inputs.startPosition },
          teleop: {},
          endgame: {},
        },
      };

      await saveScoutingEntry(entry as never, rescout);

      try {
        await maybeRecordCommentAchievement(existingEntry?.comments);
      } catch (gamificationError) {
        console.warn('Failed to process comment achievement tracking:', gamificationError);
      }

      toast.success('No-show match submitted');
      clearScoutingLocalStorage();
      if (!isRescout) advanceStoredMatchNumber(inputs.matchNumber);

      if (onSuccess) {
        onSuccess();
      }
      return true;
    }

    // Get all phase data from localStorage
    const autoActions = getActionsFromLocalStorage('auto');
    const teleopActions = getActionsFromLocalStorage('teleop');
    const autoRobotStatus = getRobotStatusFromLocalStorage('auto');
    const teleopRobotStatus = getRobotStatusFromLocalStorage('teleop');
    const endgameRobotStatus = getRobotStatusFromLocalStorage('endgame');

    // Transform action arrays to counter fields using game-specific transformation
    const transformedGameData = transformation.transformActionsToCounters({
      autoActions,
      teleopActions,
      autoRobotStatus,
      teleopRobotStatus,
      endgameRobotStatus,
      startPosition: inputs.startPosition,
    });

    // Broken down time and defense are the same in every game, so the season's code doesn't
    // handle them.
    const downPeriods = endMatch(loadDownPeriods());
    const defense = loadDefense();
    const gameData = {
      ...transformedGameData,
      auto: { ...(transformedGameData.auto as object), ...downTotals(downPeriods, 'auto') },
      teleop: {
        ...(transformedGameData.teleop as object),
        ...downTotals(downPeriods, 'teleop'),
        // Most robots never defend, and QR codes have little room.
        ...(defense.length > 0 && { defense }),
      },
    };

    // Create the scouting entry
    const scoutingEntry: Record<string, unknown> = {
      id: entryId,
      scoutName: inputs.scoutName || '',
      teamNumber: parseInt(inputs.selectTeam) || 0,
      matchNumber: numericMatch,
      eventKey: inputs.eventKey,
      matchKey: matchKey,
      allianceColor: inputs.alliance,
      timestamp: Date.now(),
      gameData,
      comments: comment,
    };

    // Save to database
    await saveScoutingEntry(scoutingEntry as never, rescout);

    try {
      await maybeRecordCommentAchievement(existingEntry?.comments);
    } catch (gamificationError) {
      console.warn('Failed to process comment achievement tracking:', gamificationError);
    }

    // Clear action stacks and robot status
    clearScoutingLocalStorage();

    // Update match counter
    if (!isRescout) advanceStoredMatchNumber(inputs.matchNumber);

    toast.success('Match data saved successfully!');
    onSuccess?.();
    return true;
  } catch (error) {
    console.error('Error saving match data:', error);
    toast.error('Error saving match data');
    onError?.(error as Error);
    return false;
  }
}
