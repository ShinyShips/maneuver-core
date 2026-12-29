import { loadScoutingEntriesByEvent } from '@/core/db/database';
import { matchLabel, parseMatchKey } from '@/core/lib/matchKeys';
import { useEffect, useState } from 'react';

const NONE: ReadonlyMap<number, string[]> = new Map();

/** What scouts wrote about each team at an event, such as "Qual 14: tipped twice". Latest first. */
export function useScoutComments(eventKey: string): ReadonlyMap<number, string[]> {
  const [comments, setComments] = useState(NONE);

  useEffect(() => {
    let isCurrent = true;
    const load = async () => {
      const entries = await loadScoutingEntriesByEvent(eventKey);
      const byTeam = new Map<number, string[]>();
      for (const entry of entries.sort((a, b) => b.timestamp - a.timestamp)) {
        const comment = entry.comments?.trim();
        if (!comment) continue;
        const match = parseMatchKey(entry.matchKey);
        const label = match
          ? matchLabel(match.matchType, match.matchNumber)
          : `Match ${entry.matchNumber}`;
        const own = byTeam.get(entry.teamNumber) ?? [];
        byTeam.set(entry.teamNumber, [...own, `${label}: ${comment}`]);
      }
      if (isCurrent) setComments(byTeam);
    };
    load().catch(error => console.error('Could not load the scout comments:', error));
    return () => {
      isCurrent = false;
    };
  }, [eventKey]);

  return comments;
}
