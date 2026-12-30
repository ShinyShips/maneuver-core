import { useScoutComments } from '@/core/hooks/useScoutComments';
import { ordinal, PICK_NAMES } from '@/core/lib/allianceBoard';
import { findTeam } from '@/core/lib/allianceSelection';
import { isMainList, type PickListRecord } from '@/core/lib/pickListStorage';
import type { EventTeam } from '@/core/lib/teamSort';
import { useMemo } from 'react';

/** Everything the Pick Lists page can say about the teams at an event. */
export function useTeamInfo(
  eventKey: string,
  { selection, lists, doNotPick, notes }: PickListRecord,
  teams: EventTeam[],
  myTeam: number | null
) {
  const comments = useScoutComments(eventKey);
  const byNumber = useMemo(() => new Map(teams.map(entry => [entry.team, entry])), [teams]);
  /** Null if nobody recorded any. */
  const defense = useMemo(() => {
    const records = teams.flatMap(({ stats }) => stats?.defended ?? []);
    return records.length > 0 ? records : null;
  }, [teams]);

  return {
    everyone: useMemo(() => teams.map(({ team }) => team), [teams]),
    defense,
    notes,
    statsOf: (team: number) => byNumber.get(team)?.stats,
    commentsOn: (team: number) => comments.get(team) ?? [],
    /** Whether a team can still be picked. */
    isAvailable: (team: number) =>
      findTeam(selection, team) === null && !selection.declined.includes(team),
    /** Such as "Alliance 2, Pick 1" or "Primary 3rd, Defense 1st". */
    describe: (team: number): string => {
      const at = findTeam(selection, team);
      const declined = selection.declined.includes(team);
      if (at)
        return `Alliance ${at.alliance}, ${PICK_NAMES[at.pick]}${declined ? '. Declined' : ''}`;
      if (declined) return 'Declined, can’t be picked';
      if (team === myTeam) return 'Your team';
      const on = lists
        .filter(list => list.teams.includes(team))
        .map(
          list =>
            `${isMainList(list) ? 'Primary' : list.name} ${ordinal(list.teams.indexOf(team) + 1)}`
        );
      if (doNotPick.includes(team)) on.unshift('Do not pick');
      if (!byNumber.has(team)) return 'Not in this event’s data';
      return on.join(', ') || 'Not on a list';
    },
  };
}

export type TeamInfo = ReturnType<typeof useTeamInfo>;
