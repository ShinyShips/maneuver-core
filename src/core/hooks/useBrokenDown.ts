import { useEffect, useState } from 'react';
import {
  endMatch,
  enterPhase,
  isDown,
  loadDownPeriods,
  saveDownPeriods,
  toggleDown,
  undoToggle,
  type BrokenDownPhase,
  type DownPeriod,
} from '@/core/lib/brokenDown';

/**
 * Tracks when the robot can't drive. The list covers the whole match, so a robot that breaks down
 * in auto is still down in teleop, and a reload changes nothing.
 */
export function useBrokenDown(phase: BrokenDownPhase) {
  const [periods, setPeriods] = useState(() => enterPhase(loadDownPeriods(), phase));

  useEffect(() => saveDownPeriods(periods), [periods]);

  return {
    isDown: isDown(periods),
    /** Returns the list from before the press, for `undo`. */
    toggle(): DownPeriod[] {
      setPeriods(toggleDown(periods, phase));
      return periods;
    },
    undo: (before: DownPeriod[]) => setPeriods(undoToggle(periods, before, phase)),
    /** Saved right away, because the page closes next. */
    endMatch() {
      const ended = endMatch(periods);
      saveDownPeriods(ended);
      setPeriods(ended);
    },
  };
}
