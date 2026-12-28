import { useEffect, useMemo, useState } from 'react';
import { buildMatchKey, isMatchNumber, type MatchType } from '@/core/lib/matchKeys';
import {
  fillLineup,
  loadScoutedTeams,
  scheduledTeams,
  type Alliance,
  type ScoutedTeam,
} from '@/core/lib/matchLineup';
import { loadSchedule } from '@/core/lib/matchScheduleStorage';

interface Choice {
  /** The match it was made for. It counts for no other. */
  context: string;
  alliance: Alliance | null;
  team: string;
  isTyped: boolean;
}

interface GameStartTeamOptions {
  eventKey: string;
  matchType: MatchType;
  matchNumber: string;
  isPractice: boolean;
  /** This device's role, such as red-2. A lead has no team of their own. */
  role: string;
  scoutName: string;
  /** What was chosen before, when the scout comes back from the next page. */
  initial?: { alliance?: string; team?: string };
}

const isAlliance = (value: unknown): value is Alliance => value === 'red' || value === 'blue';

/**
 * Which team to scout. The role's team is picked unless the scout chooses another one for this very
 * match. It's worked out while rendering, so a match never starts with the previous match's team.
 */
export function useGameStartTeam({
  eventKey,
  matchType,
  matchNumber,
  isPractice,
  role,
  scoutName,
  initial,
}: GameStartTeamOptions) {
  const [, ownAlliance, ownPlace] = /^(red|blue)-([123])$/.exec(role) ?? [];
  const own = isAlliance(ownAlliance)
    ? { alliance: ownAlliance, position: Number(ownPlace) }
    : null;

  const isValidMatch = isMatchNumber(matchNumber);
  const matchKey = isValidMatch ? buildMatchKey(matchType, matchNumber) : '';
  const context = [eventKey, matchKey, role, isPractice].join('|');

  const [choice, setChoice] = useState<Choice | null>(() =>
    initial?.team && isAlliance(initial.alliance)
      ? { context, alliance: initial.alliance, team: initial.team, isTyped: false }
      : null
  );
  const [loaded, setLoaded] = useState<{ context: string; teams: ScoutedTeam[] } | null>(null);

  useEffect(() => {
    if (!isValidMatch || isPractice) return;
    let isCurrent = true;
    loadScoutedTeams({ eventKey, matchType, matchNumber })
      .then(teams => {
        if (isCurrent) setLoaded({ context, teams });
      })
      .catch(error => console.error('Error loading who was scouted:', error));
    return () => {
      isCurrent = false;
    };
  }, [context, eventKey, matchType, matchNumber, isValidMatch, isPractice]);

  const lastMatch = useMemo(
    () => Math.max(0, ...loadSchedule(eventKey).map(({ matchNum }) => matchNum)),
    [eventKey]
  );
  const scouted = useMemo(
    () => (loaded?.context === context && !isPractice ? loaded.teams : []),
    [loaded, context, isPractice]
  );
  const ownPosition = own?.position ?? 0;
  const lineup = useMemo(() => {
    const slots = (alliance: Alliance) =>
      isValidMatch
        ? fillLineup(
            scheduledTeams({ eventKey, matchType, matchNumber }, alliance, isPractice),
            scouted.filter(entry => entry.alliance === alliance),
            { position: alliance === ownAlliance ? ownPosition : 0, scoutName }
          )
        : [];
    return { blue: slots('blue'), red: slots('red') };
  }, [
    isValidMatch,
    eventKey,
    matchType,
    matchNumber,
    isPractice,
    scouted,
    ownAlliance,
    ownPosition,
    scoutName,
  ]);

  const current = choice?.context === context ? choice : null;
  const hasLineup = lineup.blue.length + lineup.red.length > 0;
  const alliance = current ? current.alliance : (own?.alliance ?? null);
  const team = current
    ? current.team
    : ((own && lineup[own.alliance][own.position - 1]?.team) ?? '');
  const slot = alliance ? lineup[alliance].findIndex(entry => entry.team === team) : -1;
  // A team that has left the line-up, because someone reported a swap, is shown as a typed one.
  const isTyping = !hasLineup || !!current?.isTyped || (!!current?.team && slot < 0);

  const choose = (next: Omit<Choice, 'context'>) => setChoice({ context, ...next });
  return {
    own,
    lineup,
    hasLineup,
    /** Zero without a schedule for this event. */
    lastMatch,
    alliance,
    team: Number(team) > 0 ? team : '',
    /** From 1 to 3 for a team in the line-up. */
    position: isTyping || slot < 0 ? null : slot + 1,
    isTyping,
    alreadyScouted: scouted.find(entry => entry.team === team && entry.alliance === alliance),
    pickSlot: (nextAlliance: Alliance, nextTeam: string) =>
      choose({ alliance: nextAlliance, team: nextTeam, isTyped: false }),
    startTyping: () => choose({ alliance, team: '', isTyped: true }),
    typeTeam: (value: string) =>
      choose({ alliance, team: value.replace(/\D/g, '').slice(0, 5), isTyped: true }),
    pickAlliance: (nextAlliance: Alliance) =>
      choose({ alliance: nextAlliance, team: isTyping ? team : '', isTyped: true }),
    backToLineup: () => setChoice(null),
  };
}

export type GameStartTeam = ReturnType<typeof useGameStartTeam>;
