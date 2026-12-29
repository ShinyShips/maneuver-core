import { pitDB } from '@/core/db/database';
import { loadApiData } from '@/core/lib/apiData';
import { hasMatchPlan, MATCH_PLAN_KEYS } from '@/core/lib/matchPlan';
import { loadAnySchedule } from '@/core/lib/matchScheduleStorage';
import { pickListEvents, pickListKey } from '@/core/lib/pickListStorage';
import { loadScoutingData } from '@/core/lib/scoutingDataUtils';
import { gamificationDB as gameDB } from '@/game-template/gamification';
import { useCallback, useEffect, useState } from 'react';

const formatDataSize = (data: string) => {
  const bytes = new Blob([data]).size;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const sizeOf = (items: unknown[]) => formatDataSize(items.length ? JSON.stringify(items) : '');

const sizeOfKeys = (keys: readonly string[]) =>
  formatDataSize(keys.map(key => localStorage.getItem(key) ?? '').join(''));

const EMPTY_STATS = {
  scoutingDataCount: 0,
  pitScoutingDataCount: 0,
  matchDataCount: 0,
  scoutGameDataCount: 0,
  apiDataCount: 0,
  /** The events that have pick lists or alliances. */
  pickListEvents: [] as string[],
  hasMatchPlan: false,
  scoutingDataSize: '0 B',
  pitScoutingDataSize: '0 B',
  matchDataSize: '0 B',
  scoutGameDataSize: '0 B',
  apiDataSize: '0 B',
  pickListSize: '0 B',
  matchPlanSize: '0 B',
};
export type DataStats = typeof EMPTY_STATS;

/** One loader for each kind of data, so that one that fails doesn't hide the others. */
const LOADERS: (() => Partial<DataStats> | Promise<Partial<DataStats>>)[] = [
  async () => {
    const entries = await loadScoutingData();
    return { scoutingDataCount: entries.length, scoutingDataSize: sizeOf(entries) };
  },
  async () => {
    const reports = await pitDB.pitScoutingData.toArray();
    return { pitScoutingDataCount: reports.length, pitScoutingDataSize: sizeOf(reports) };
  },
  async () => {
    const entries = [...(await gameDB.scouts.toArray()), ...(await gameDB.predictions.toArray())];
    return { scoutGameDataCount: entries.length, scoutGameDataSize: sizeOf(entries) };
  },
  async () => {
    const items = await loadApiData();
    return { apiDataCount: items.length, apiDataSize: sizeOf(items) };
  },
  () => {
    const schedule = loadAnySchedule();
    return { matchDataCount: schedule.length, matchDataSize: sizeOf(schedule) };
  },
  () => {
    const events = pickListEvents();
    return { pickListEvents: events, pickListSize: sizeOfKeys(events.map(pickListKey)) };
  },
  () => {
    const isSaved = hasMatchPlan();
    return { hasMatchPlan: isSaved, matchPlanSize: sizeOfKeys(isSaved ? MATCH_PLAN_KEYS : []) };
  },
];

/** How much of each kind of data is on this device. */
export const useDataStats = () => {
  const [stats, setStats] = useState<DataStats>(EMPTY_STATS);

  const refreshData = useCallback(async () => {
    const results = await Promise.allSettled(LOADERS.map(async load => load()));
    const loaded = results.map(result => {
      if (result.status === 'fulfilled') return result.value;
      console.error('Error counting stored data:', result.reason);
      return {};
    });
    setStats(Object.assign({}, EMPTY_STATS, ...loaded));
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  return { stats, refreshData };
};
