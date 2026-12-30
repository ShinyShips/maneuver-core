import type { ScoutingEntryBase } from '@/core/types/scouting-entry';

/** How much it kept the other robot from scoring. */
export const DEFENSE_RESULTS = ['very', 'somewhat', 'not'] as const;
export type DefenseResult = (typeof DEFENSE_RESULTS)[number];

/** One time a robot defended another in a match. Saved in `gameData.teleop.defense`. */
export interface DefensePlay {
  /** The team it defended. */
  team: number;
  result: DefenseResult;
}

/** What scouts saw of one robot defending another, over a whole event. */
export interface DefenseRecord {
  defender: number;
  target: number;
  times: number;
  very: number;
  somewhat: number;
  not: number;
}

export const DEFENSE_STORAGE_KEY = 'defensePlays';

/** Leaves out anything damaged, because matches also arrive from other devices. */
const readPlays = (value: unknown): DefensePlay[] =>
  Array.isArray(value)
    ? value.filter(
        play =>
          Number.isInteger(play?.team) && play.team > 0 && DEFENSE_RESULTS.includes(play.result)
      )
    : [];

/** The match being scouted, so that a reload changes nothing. */
export function loadDefense(): DefensePlay[] {
  try {
    return readPlays(JSON.parse(localStorage.getItem(DEFENSE_STORAGE_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

export const saveDefense = (plays: DefensePlay[]): void =>
  localStorage.setItem(DEFENSE_STORAGE_KEY, JSON.stringify(plays));

/** Who the robot defended in a saved match. */
export const defenseIn = (entry: { gameData?: unknown }): DefensePlay[] =>
  readPlays((entry.gameData as { teleop?: { defense?: unknown } } | undefined)?.teleop?.defense);

/** For a spreadsheet, such as "3011 very; 4006 not". */
export const defenseText = (plays: unknown): string =>
  readPlays(plays)
    .map(({ team, result }) => `${team} ${result}`)
    .join('; ');

/** Adds up records of the same two robots, such as from two events. */
export function mergeRecords(records: DefenseRecord[]): DefenseRecord[] {
  const merged = new Map<string, DefenseRecord>();
  for (const record of records) {
    const key = `${record.defender} ${record.target}`;
    const sum = merged.get(key);
    if (!sum) merged.set(key, { ...record });
    else for (const part of ['times', ...DEFENSE_RESULTS] as const) sum[part] += record[part];
  }
  return [...merged.values()];
}

/** Everyone the scouted teams defended. Leaves out the matches that stats leave out. */
export const defenseRecords = (
  entries: Pick<ScoutingEntryBase, 'teamNumber' | 'gameData' | 'noShow' | 'ignoreForStats'>[]
): DefenseRecord[] =>
  mergeRecords(
    entries
      .filter(({ noShow, ignoreForStats }) => !noShow && !ignoreForStats)
      .flatMap(entry =>
        defenseIn(entry).map(({ team, result }) => ({
          defender: entry.teamNumber,
          target: team,
          times: 1,
          very: 0,
          somewhat: 0,
          not: 0,
          [result]: 1,
        }))
      )
  );

/** Such as "2 times, very effective" or "3 times (2 very, 1 not effective)". */
export function describeDefense(record: DefenseRecord): string {
  const times = record.times === 1 ? 'once' : `${record.times} times`;
  const results = DEFENSE_RESULTS.filter(result => record[result] > 0);
  const [only] = results;
  if (!only) return times;
  if (record[only] === record.times) return `${times}, ${only} effective`;
  return `${times} (${results.map(result => `${record[result]} ${result}`).join(', ')} effective)`;
}

/** Everyone who has defended this team. The ones it worked for most often come first. */
export const defendersOf = (records: DefenseRecord[], target: number): DefenseRecord[] =>
  records
    .filter(record => record.target === target)
    .sort(
      (a, b) =>
        b.very - a.very || b.somewhat - a.somewhat || a.not - b.not || a.defender - b.defender
    );

/** Everyone this team has defended, the most often first. It isn't a score. */
export const defendedBy = (records: DefenseRecord[], defender: number): DefenseRecord[] =>
  records
    .filter(record => record.defender === defender)
    .sort((a, b) => b.times - a.times || a.target - b.target);
