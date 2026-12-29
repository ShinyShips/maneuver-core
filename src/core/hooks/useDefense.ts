import { loadDefense, saveDefense, type DefensePlay } from '@/core/lib/defense';
import { useEffect, useState } from 'react';

/** Who the robot defended in the match being scouted. A reload changes nothing. */
export function useDefense() {
  const [plays, setPlays] = useState(loadDefense);

  useEffect(() => saveDefense(plays), [plays]);

  return {
    plays,
    /** Returns the list from before, for `undo`. */
    add(play: DefensePlay): DefensePlay[] {
      setPlays([...plays, play]);
      return plays;
    },
    undo: (before: DefensePlay[]) => setPlays(before),
  };
}
