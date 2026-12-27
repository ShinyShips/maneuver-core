import {
  loadAllPitScoutingEntries,
  loadScoutingEntriesByMatch,
  subscribePitReportChanges,
} from '@/core/db/database';
import { useAllTeamStats } from '@/core/hooks/useAllTeamStats';
import { useMatchPlan } from '@/core/hooks/useMatchPlan';
import type { Alliance } from '@/core/lib/allianceTypes';
import { pickedAuto, SLOTS } from '@/core/lib/matchPlan';
import { loadScoutingData } from '@/core/lib/scoutingDataUtils';
import { collectTeamAutos, type TeamAuto } from '@/core/lib/teamAutos';
import type { TeamStats } from '@/core/types/team-stats';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const EVENT_KEY = 'matchStrategyEventFilter';
/** How long to wait for more digits before looking a match up. */
const LOOKUP_DELAY_MS = 500;

const normalize = (eventKey: string | null | undefined) => (eventKey ?? '').trim().toLowerCase();
const currentEvent = () => (localStorage.getItem('eventKey') ?? '').trim();

interface ScheduledMatch {
  matchNum: number;
  redAlliance?: (string | number)[];
  blueAlliance?: (string | number)[];
}

/** The saved schedule doesn't say which event it is for, so it counts for the current one only. */
function loadSchedule(eventKey: string): ScheduledMatch[] {
  if (!eventKey || normalize(eventKey) !== normalize(currentEvent())) return [];
  try {
    const schedule = JSON.parse(localStorage.getItem('matchData') || '[]');
    return Array.isArray(schedule) ? schedule : [];
  } catch {
    return [];
  }
}

function loadAlliances(): Alliance[] {
  try {
    const alliances = JSON.parse(localStorage.getItem('confirmedAlliances') || '[]');
    return Array.isArray(alliances) ? alliances : [];
  } catch {
    return [];
  }
}

/** Red's three teams and then Blue's, with null for the ones that are missing. */
const toSlots = (red: (string | number)[], blue: (string | number)[]) =>
  SLOTS.map(slot => Number(slot < 3 ? red[slot] : blue[slot - 3]) || null);

async function findMatchTeams(
  matchNumber: number,
  eventKey: string
): Promise<(number | null)[] | null> {
  const scheduled = loadSchedule(eventKey).find(({ matchNum }) => Number(matchNum) === matchNumber);
  if (scheduled?.redAlliance && scheduled.blueAlliance)
    return toSlots(scheduled.redAlliance, scheduled.blueAlliance);

  const entries = (await loadScoutingEntriesByMatch(matchNumber)).filter(
    entry => !eventKey || normalize(entry.eventKey) === normalize(eventKey)
  );
  const teamsOf = (alliance: 'red' | 'blue') =>
    [
      ...new Set(
        entries
          .filter(entry => entry.allianceColor === alliance && entry.teamNumber)
          .map(entry => entry.teamNumber)
      ),
    ].sort((a, b) => a - b);
  const teams = toSlots(teamsOf('red'), teamsOf('blue'));
  return teams.some(team => team !== null) ? teams : null;
}

export type MatchLookup = 'idle' | 'searching' | 'found' | 'missing';

/** The match plan, with what this device knows about its event, match and teams. */
export const useMatchStrategy = () => {
  const matchPlan = useMatchPlan();
  const { plan, setTeams } = matchPlan;
  const [selectedEvent, setSelectedEvent] = useState(
    () => (localStorage.getItem(EVENT_KEY) ?? '').trim() || currentEvent()
  );
  const [availableEvents, setAvailableEvents] = useState<string[]>([]);
  const [availableTeams, setAvailableTeams] = useState<number[]>([]);
  const [alliances, setAlliances] = useState<Alliance[]>([]);
  const [autos, setAutos] = useState<TeamAuto[]>([]);
  const [lookup, setLookup] = useState<MatchLookup>('idle');
  const { teamStats } = useAllTeamStats(selectedEvent || undefined);

  const loadEventData = useCallback(async () => {
    setAlliances(loadAlliances());
    try {
      const [entries, pitReports] = await Promise.all([
        loadScoutingData(),
        loadAllPitScoutingEntries(),
      ]);
      setAutos(collectTeamAutos(entries, pitReports));
      const events = [
        ...new Set([...entries.map(({ eventKey }) => (eventKey ?? '').trim()), currentEvent()]),
      ]
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b));
      const find = (eventKey: string) =>
        events.find(event => normalize(event) === normalize(eventKey));
      const event = find(selectedEvent) ?? find(currentEvent()) ?? events[0] ?? '';
      setAvailableEvents(events);
      setSelectedEvent(event);

      const teams = entries
        .filter(({ eventKey }) => !event || normalize(eventKey) === normalize(event))
        .map(({ teamNumber }) => teamNumber);
      // Teams from the schedule can be picked before anyone has scouted them.
      const scheduled = loadSchedule(event).flatMap(({ redAlliance = [], blueAlliance = [] }) =>
        [...redAlliance, ...blueAlliance].map(Number)
      );
      setAvailableTeams(
        [...new Set([...teams, ...scheduled])].filter(team => team > 0).sort((a, b) => a - b)
      );
    } catch (error) {
      console.error('Error loading scouting data:', error);
    }
  }, [selectedEvent]);

  useEffect(() => {
    void loadEventData();
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadEventData();
    };
    window.addEventListener('storage', refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const unsubscribe = subscribePitReportChanges(() => void loadEventData());
    return () => {
      unsubscribe();
      window.removeEventListener('storage', refresh);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [loadEventData]);

  useEffect(() => {
    if (selectedEvent) localStorage.setItem(EVENT_KEY, selectedEvent);
    else localStorage.removeItem(EVENT_KEY);
  }, [selectedEvent]);

  const lookupTimer = useRef<ReturnType<typeof setTimeout>>();
  const latestLookup = useRef(0);
  const cancelLookup = () => {
    clearTimeout(lookupTimer.current);
    latestLookup.current += 1;
    setLookup('idle');
  };
  useEffect(
    () => () => {
      clearTimeout(lookupTimer.current);
      latestLookup.current += 1;
    },
    []
  );

  /**
   * For a number someone typed. Only then are the teams filled in, so that a reload never replaces
   * teams that were picked by hand.
   */
  const changeMatchNumber = (value: string) => {
    matchPlan.setMatchNumber(value);
    cancelLookup();
    const matchNumber = Number(value);
    if (!Number.isInteger(matchNumber) || matchNumber <= 0) return;
    const id = latestLookup.current;
    lookupTimer.current = setTimeout(async () => {
      setLookup('searching');
      const teams = await findMatchTeams(matchNumber, selectedEvent).catch(error => {
        console.error('Error looking up match teams:', error);
        return null;
      });
      // Something newer was typed or picked while this was searching.
      if (id !== latestLookup.current) return;
      if (teams) setTeams(teams);
      setLookup(teams ? 'found' : 'missing');
    }, LOOKUP_DELAY_MS);
  };

  const changeTeam = (slot: number, team: number | null) => {
    cancelLookup();
    matchPlan.setTeam(slot, team);
  };

  const applyAlliance = (side: 'red' | 'blue', { captain, pick1, pick2 }: Alliance) => {
    cancelLookup();
    const picks = [captain, pick1, pick2].map(team => team || null);
    setTeams(
      side === 'red' ? [...picks, ...plan.teams.slice(3)] : [...plan.teams.slice(0, 3), ...picks]
    );
  };

  /** By slot. Null for a team nobody has scouted. */
  const scouted = useMemo<(TeamStats | null)[]>(
    () => plan.teams.map(team => teamStats.find(stats => stats.teamNumber === team) ?? null),
    [plan.teams, teamStats]
  );

  /** By slot. Null if none is picked, or if this device doesn't have it any more. */
  const pickedAutos = useMemo(
    () =>
      SLOTS.map(slot => {
        const pick = pickedAuto(plan, slot);
        return (
          (pick && autos.find(({ source, id }) => source === pick.source && id === pick.id)) ?? null
        );
      }),
    [plan, autos]
  );

  return {
    ...matchPlan,
    autos,
    pickedAutos,
    selectedEvent,
    setSelectedEvent,
    availableEvents,
    availableTeams,
    alliances,
    scouted,
    lookup,
    changeMatchNumber,
    changeTeam,
    applyAlliance,
  };
};
