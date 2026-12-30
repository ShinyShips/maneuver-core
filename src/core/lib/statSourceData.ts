import { proxyGetJson } from '@/core/lib/apiProxy';
import Dexie, { type Table } from 'dexie';

/** What an outside service knows about each team, by team number. */
export type TeamRows = Record<number, Record<string, unknown>>;

interface SavedRows {
  id: string;
  fetchedAt: number;
  teams: TeamRows;
}

/** Saved apart from `localStorage`, which drawings need the room in. */
class StatSourceDB extends Dexie {
  rows!: Table<SavedRows, string>;

  constructor() {
    super('StatSourceDB');
    this.version(1).stores({ rows: 'id' });
  }
}
export const statSourceDB = new StatSourceDB();

const MINUTE = 60_000;
/** match13 sends at most this many teams at a time. */
const PAGE_SIZE = 1000;

/** Real events look like 2027casj. Anything else would only waste a request. */
export const isOfficialEvent = (eventKey: string): boolean =>
  /^20\d{2}[a-z][a-z0-9]*$/.test(eventKey);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Throws on anything but a list, such as the page a server without the proxy sends back. */
function listOf(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new Error('The stats came back in an unknown form.');
  return value.filter(isRecord);
}

const byTeam = (
  rows: Record<string, unknown>[],
  read: (row: Record<string, unknown>) => [team: unknown, data: Record<string, unknown>]
): TeamRows => Object.fromEntries(rows.map(read).filter(([team]) => Number(team) > 0)) as TeamRows;

type Match13Page = { teams?: unknown; nextPage?: number | null; total?: number };

async function fetchMatch13Event(eventKey: string): Promise<TeamRows> {
  const { teams } = await proxyGetJson<Match13Page>('match13', `/v1/events/${eventKey}/teams`);
  return byTeam(listOf(teams), row => [row.teamNumber, { ...row, xp: row.xpEnd }]);
}

async function fetchMatch13Season(year: string): Promise<TeamRows> {
  const getPage = (page: number) =>
    proxyGetJson<Match13Page>('match13', `/v1/years/${year}/teams?page=${page}&limit=${PAGE_SIZE}`);
  const first = await getPage(1);
  const pages = Math.ceil((Number(first.total) || 0) / PAGE_SIZE);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, index) => getPage(index + 2))
  );
  // Only what a season might show, because this is every team there is.
  return byTeam(
    [first, ...rest].flatMap(({ teams }) => listOf(teams)),
    ({ teamNumber, xp, xAuto, xTele, xEnd, opr }) => [teamNumber, { xp, xAuto, xTele, xEnd, opr }]
  );
}

async function fetchStatbotics(eventKey: string): Promise<TeamRows> {
  const rows = await proxyGetJson<unknown>('statbotics', `/team_events?event=${eventKey}`);
  return byTeam(listOf(rows), ({ team, epa }) => [
    team,
    isRecord(epa) && isRecord(epa.breakdown) ? epa.breakdown : {},
  ]);
}

/** Every list the page can use. Each is saved on its own. */
const LISTS = {
  match13Event: { fetch: fetchMatch13Event, maxAge: 5 * MINUTE },
  match13Season: { fetch: fetchMatch13Season, maxAge: 6 * 60 * MINUTE },
  statbotics: { fetch: fetchStatbotics, maxAge: 5 * MINUTE },
};
export type StatList = keyof typeof LISTS;

export const loadSavedRows = (list: StatList, key: string): Promise<SavedRows | undefined> =>
  statSourceDB.rows.get(`${list}:${key}`);

/** When each list was last asked for, so that a service that is down isn't asked constantly. */
const attempts = new Map<string, number>();

/** Fetches a list if the saved one is old. Returns null if there is nothing newer to show. */
export async function refreshRows(list: StatList, key: string): Promise<SavedRows | null> {
  const id = `${list}:${key}`;
  const { fetch, maxAge } = LISTS[list];
  const now = Date.now();
  if (now - (attempts.get(id) ?? 0) < Math.min(maxAge, 5 * MINUTE)) return null;
  const saved = await loadSavedRows(list, key);
  if (saved && now - saved.fetchedAt < maxAge) return null;
  attempts.set(id, now);

  const teams = await fetch(key);
  // An empty answer must not replace numbers that were there before.
  if (!Object.keys(teams).length && saved) return null;
  const rows = { id, fetchedAt: Date.now(), teams };
  await statSourceDB.rows.put(rows);
  return rows;
}

export const forgetAttempts = (): void => attempts.clear();

/** One event's numbers, or everything. The season's numbers aren't part of any event. */
export async function clearStatSources(eventKey?: string): Promise<void> {
  if (eventKey === undefined) await statSourceDB.rows.clear();
  else {
    const event = eventKey.trim().toLowerCase();
    await statSourceDB.rows.bulkDelete([`match13Event:${event}`, `statbotics:${event}`]);
  }
  // So that they can be downloaded again right away.
  forgetAttempts();
}
