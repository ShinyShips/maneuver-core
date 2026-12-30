import { SCHEDULE_KEYS } from '@/core/lib/matchScheduleStorage';
import { clearStatSources, statSourceDB } from '@/core/lib/statSourceData';
import { clearAllTBACache, tbaCacheDB } from '@/core/lib/tbaCache';

/** Pit assignments are here too, because they are made from the downloaded teams. */
const isApiKey = (key: string): boolean =>
  ['tba_', 'nexus_', 'pit_assignments_', 'match_results_', 'matchResults_', 'stakesAwarded_'].some(
    part => key.includes(part)
  ) || ['eventsList', 'eventKey', 'current_event', ...SCHEDULE_KEYS].includes(key);

/** Everything downloaded from the internet, wherever it is kept. */
export async function loadApiData(): Promise<unknown[]> {
  const stored = Object.keys(localStorage)
    .filter(isApiKey)
    .map(key => localStorage.getItem(key));
  const [matches, stats] = await Promise.all([
    tbaCacheDB.matches.toArray(),
    statSourceDB.rows.toArray(),
  ]);
  return [...stored, ...matches, ...stats];
}

export async function clearApiData(): Promise<void> {
  Object.keys(localStorage)
    .filter(isApiKey)
    .forEach(key => localStorage.removeItem(key));
  await clearAllTBACache();
  await clearStatSources();
}
