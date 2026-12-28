import {
  isOfficialEvent,
  loadSavedRows,
  refreshRows,
  type StatList,
  type TeamRows,
} from '@/core/lib/statSourceData';
import type { StatSource } from '@/core/types/match-strategy';
import { matchStrategyConfig } from '@/game-template/match-strategy-config';
import { useEffect, useMemo, useState } from 'react';

const CHOICE_KEY = 'matchStrategyStatSource';
const REFRESH_MS = 5 * 60_000;
/** Which source to start with. A season may show only some of them. */
const DEFAULT_ORDER: readonly StatSource[] = ['xp', 'scouted', 'epa', 'opr'];

interface LoadedList {
  key: string;
  fetchedAt: number;
  teams: TeamRows;
}

export interface OutsideSource {
  /** What the source knows about a team. */
  teams: TeamRows;
  fetchedAt: number;
}

const isShown = (source: StatSource) => matchStrategyConfig.sources[source] !== undefined;

/** A list from the device right away, and a newer one from the internet when there is one. */
function useStatList(list: StatList, key: string | null) {
  const [loaded, setLoaded] = useState<LoadedList | null>(null);
  /** The key that was looked for everywhere, whether or not anything was found. */
  const [checkedKey, setCheckedKey] = useState<string | null>(null);

  useEffect(() => {
    if (key === null) return;
    let isCurrent = true;
    const show = (rows: Omit<LoadedList, 'key'> | null | undefined) => {
      if (isCurrent && rows) setLoaded({ key, fetchedAt: rows.fetchedAt, teams: rows.teams });
    };
    const refresh = async () => {
      if (!navigator.onLine || document.visibilityState !== 'visible') return;
      try {
        show(await refreshRows(list, key));
      } catch (error) {
        // The page works without it, and the saved numbers stay.
        console.warn(`Could not update ${list}:`, error);
      }
    };
    void loadSavedRows(list, key)
      .then(show)
      .catch(error => console.warn(`Could not read ${list}:`, error))
      .then(refresh)
      .finally(() => {
        if (isCurrent) setCheckedKey(key);
      });

    const handleReturn = () => void refresh();
    const timer = setInterval(handleReturn, REFRESH_MS);
    window.addEventListener('online', handleReturn);
    window.addEventListener('focus', handleReturn);
    return () => {
      isCurrent = false;
      clearInterval(timer);
      window.removeEventListener('online', handleReturn);
      window.removeEventListener('focus', handleReturn);
    };
  }, [list, key]);

  return { rows: loaded?.key === key ? loaded : null, isChecked: checkedKey === key };
}

/**
 * The outside numbers for an event, and which source is chosen.
 * @param teams The teams that need numbers.
 */
export function useStatSources(eventKey: string, teams: number[]) {
  const [choice, setChoice] = useState(() => localStorage.getItem(CHOICE_KEY) as StatSource | null);

  const event = eventKey.trim().toLowerCase();
  const isOfficial = isOfficialEvent(event);
  const usesMatch13 = isOfficial && (isShown('xp') || isShown('opr'));
  const { rows: eventList, isChecked } = useStatList('match13Event', usesMatch13 ? event : null);
  // The event's list only has teams that have played there. The season's list is long, so it's
  // fetched only for teams that are missing.
  const isMissingTeams = isChecked && teams.some(team => !eventList?.teams[team]);
  const { rows: seasonList } = useStatList(
    'match13Season',
    usesMatch13 && isMissingTeams ? event.slice(0, 4) : null
  );
  const { rows: epaList } = useStatList('statbotics', isOfficial && isShown('epa') ? event : null);

  const outside = useMemo(() => {
    const match13 =
      eventList || seasonList
        ? {
            teams: { ...seasonList?.teams, ...eventList?.teams },
            fetchedAt: (eventList ?? seasonList)!.fetchedAt,
          }
        : null;
    const found: Partial<Record<StatSource, OutsideSource>> = {};
    if (match13 && isShown('xp')) found.xp = match13;
    if (match13 && isShown('opr')) found.opr = match13;
    if (epaList && isShown('epa')) found.epa = epaList;
    return found;
  }, [eventList, seasonList, epaList]);

  const isAvailable = (source: StatSource): boolean => {
    if (source === 'scouted') return isShown('scouted');
    const rows = outside[source]?.teams;
    return !!rows && (teams.length ? teams.some(team => rows[team]) : Object.keys(rows).length > 0);
  };
  // Someone's own choice comes back by itself once its numbers do.
  // Until a source has numbers, the first one stands in for it.
  const shown = DEFAULT_ORDER.filter(isShown);
  const source: StatSource =
    choice && isAvailable(choice) ? choice : (shown.find(isAvailable) ?? shown[0] ?? 'scouted');

  return {
    source,
    outside,
    isAvailable,
    chooseSource(next: StatSource) {
      localStorage.setItem(CHOICE_KEY, next);
      setChoice(next);
    },
  };
}
