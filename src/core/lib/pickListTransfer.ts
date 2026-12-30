import { count } from '@/core/lib/allianceBoard';
import { adoptEvent } from '@/core/lib/matchScheduleStorage';
import {
  addToHistory,
  createRecord,
  isMainList,
  loadPickLists,
  otherEventOf,
  savePickLists,
  type PickList,
  type PickListRecord,
} from '@/core/lib/pickListStorage';

const TYPE = 'pick-lists';

/** What one device sends another. It leaves out the alliances, which change with every pick. */
export interface PickListsPayload {
  type: typeof TYPE;
  version: 1;
  eventKey: string;
  lists: { name: string; role: string | null; isMain: boolean; teams: number[] }[];
  notes: Record<number, string>;
  doNotPick: number[];
}

/** Null if there is nothing to send. */
export function createPickListsPayload(): PickListsPayload | null {
  const { eventKey, lists, notes, doNotPick } = loadPickLists().record;
  const filled = lists.filter(({ teams }) => teams.length > 0);
  if (!eventKey.trim()) return null;
  if (filled.length + doNotPick.length + Object.keys(notes).length === 0) return null;
  return {
    type: TYPE,
    version: 1,
    eventKey: eventKey.trim(),
    lists: filled.map(list => ({
      name: list.name,
      role: list.role,
      isMain: isMainList(list),
      teams: list.teams,
    })),
    notes,
    doNotPick,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const areTeams = (value: unknown): value is number[] =>
  Array.isArray(value) && value.every(team => Number.isInteger(team) && team > 0);

export function isPickListsPayload(data: unknown): data is PickListsPayload {
  if (!isRecord(data) || data.type !== TYPE || data.version !== 1) return false;
  const { eventKey, lists, notes, doNotPick } = data;
  return (
    typeof eventKey === 'string' &&
    eventKey.trim() !== '' &&
    Array.isArray(lists) &&
    lists.every(
      list =>
        isRecord(list) &&
        typeof list.name === 'string' &&
        list.name.trim() !== '' &&
        (list.role === null || typeof list.role === 'string') &&
        typeof list.isMain === 'boolean' &&
        areTeams(list.teams)
    ) &&
    isRecord(notes) &&
    Object.entries(notes).every(([team, note]) => Number(team) > 0 && typeof note === 'string') &&
    areTeams(doNotPick)
  );
}

/** Such as "2 lists, 3 notes". */
export function describePayload({ lists, notes, doNotPick }: PickListsPayload): string {
  const parts = [
    [lists.length, 'list'],
    [Object.keys(notes).length, 'note'],
    [doNotPick.length, 'Do not pick mark'],
  ] as const;
  return parts
    .filter(([amount]) => amount > 0)
    .map(([amount, name]) => count(amount, name))
    .join(', ');
}

const isSameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** "Defense (received)", and then "Defense (received 2)". */
function freeName(lists: PickList[], name: string): string {
  const isFree = (candidate: string) => !lists.some(list => isSameName(list.name, candidate));
  if (isFree(name)) return name;
  if (isFree(`${name} (received)`)) return `${name} (received)`;
  let next = 2;
  while (!isFree(`${name} (received ${next})`)) next++;
  return `${name} (received ${next})`;
}

/**
 * Adds what was received to what is here. It never replaces or reorders a list, and adds nothing
 * twice. A list with the same name that is still empty is filled instead.
 */
export function mergePickLists(
  record: PickListRecord,
  payload: PickListsPayload
): { record: PickListRecord; added: string[] } {
  const added: string[] = [];
  let lists = record.lists;
  payload.lists.forEach((sent, index) => {
    const teams = [...new Set(sent.teams)];
    const isCopy = (list: PickList) =>
      list.teams.join() === teams.join() &&
      (isSameName(list.name, sent.name) ||
        list.name.toLowerCase().startsWith(`${sent.name.toLowerCase()} (received`));
    if (teams.length === 0 || lists.some(isCopy)) return;

    const same = lists.find(list =>
      sent.isMain ? isMainList(list) : !isMainList(list) && isSameName(list.name, sent.name)
    );
    if (same?.teams.length === 0) {
      lists = lists.map(list => (list === same ? { ...list, teams } : list));
      added.push(same.name);
      return;
    }
    const name = freeName(lists, sent.name.trim());
    // Several can arrive within one millisecond.
    lists = [...lists, { id: `list-${Date.now()}-${index}`, name, role: sent.role, teams }];
    added.push(name);
  });

  const notes = { ...record.notes };
  for (const [key, note] of Object.entries(payload.notes)) {
    const team = Number(key);
    const own = notes[team];
    if (!own) notes[team] = note;
    else if (!own.includes(note)) notes[team] = `${own} / ${note}`;
  }
  const doNotPick = [...new Set([...record.doNotPick, ...payload.doNotPick])];
  const isChanged =
    lists !== record.lists ||
    doNotPick.length !== record.doNotPick.length ||
    Object.entries(notes).some(([team, note]) => record.notes[Number(team)] !== note);
  return { record: isChanged ? { ...record, lists, notes, doNotPick } : record, added };
}

/**
 * Saves what was received, with one Undo on Pick Lists, and selects its event so that it shows.
 * It is added to lists for the same event, and replaces lists for another one.
 * Returns what to tell the user. Throws if the storage is full.
 */
export function receivePickLists(payload: PickListsPayload): string {
  const eventKey = payload.eventKey.trim();
  const saved = loadPickLists();
  const otherEvent = otherEventOf(saved.record, eventKey);
  const own = otherEvent ? createRecord() : saved.record;
  const { record: merged, added } = mergePickLists(own, payload);
  const isNew = merged !== own;
  if (isNew) {
    const record = { ...merged, eventKey };
    savePickLists({
      record,
      history: addToHistory(saved.history, 'received lists', saved.record, record),
    });
  }
  const what = added.length > 0 ? added.join(', ') : 'notes and Do not pick marks';
  const message = isNew
    ? `Added ${what} for ${eventKey}.` +
      (otherEvent
        ? ` Your lists for ${otherEvent} were replaced. Undo on Pick Lists brings them back.`
        : '')
    : `You already have these pick lists for ${eventKey}.`;
  return adoptEvent(eventKey) ? `${message} Your event was changed to match.` : message;
}
