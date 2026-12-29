import { createSelection, type AllianceSelection } from '@/core/lib/allianceSelection';
import { isDemoEvent } from '@/core/lib/demoEvent';
import { getEventHistory } from '@/core/lib/tba/eventDataUtils';

export interface PickList {
  id: string;
  name: string;
  /** The season's key for what the list is for. Null for the main list, or for something else. */
  role: string | null;
  /** The best comes first. Teams stay here when they're picked. */
  teams: number[];
}

/** Everything the Pick Lists page knows about one event. */
export interface PickListRecord {
  /** The main list is always here, and comes first. */
  lists: PickList[];
  selection: AllianceSelection;
  /** By team number. */
  notes: Record<number, string>;
  doNotPick: number[];
  backups: number[];
}

/** One change that can be undone. It holds only the parts that changed, as they were before. */
export interface PickListChange {
  /** What Undo says it takes back, such as "2007 to 3". */
  label: string;
  before: Partial<PickListRecord>;
}

export interface SavedPickLists {
  record: PickListRecord;
  /** The latest comes last. */
  history: PickListChange[];
}

export const MAIN_LIST_ID = 'main';
export const isMainList = ({ id }: Pick<PickList, 'id'>) => id === MAIN_LIST_ID;

const createRecord = (): PickListRecord => ({
  lists: [{ id: MAIN_LIST_ID, name: 'Primary Pick List', role: null, teams: [] }],
  selection: createSelection(),
  notes: {},
  doNotPick: [],
  backups: [],
});

const KEY_PREFIX = 'pickList_';
export const pickListKey = (eventKey: string) => `${KEY_PREFIX}${eventKey.trim().toLowerCase()}`;

/** Every event with anything saved for it. */
export const pickListEvents = (): string[] =>
  Object.keys(localStorage)
    .filter(key => key.startsWith(KEY_PREFIX))
    .map(key => key.slice(KEY_PREFIX.length))
    .sort();

/** Whether anyone has started on lists or alliances. */
export const isStarted = ({ lists, selection }: PickListRecord): boolean =>
  lists.some(({ teams }) => teams.length > 0) || selection.alliances.flat().some(Boolean);

/** Another event with lists, for when the selected one has none. Practice lists don't count. */
export function findOtherLists(eventKey: string): string | null {
  const others = pickListEvents().filter(
    event =>
      pickListKey(event) !== pickListKey(eventKey) &&
      !isDemoEvent(event) &&
      isStarted(loadPickLists(event).record)
  );
  // The event used last is the likeliest one.
  const recent = getEventHistory().map(event => event.eventKey.trim().toLowerCase());
  return recent.find(event => others.includes(event)) ?? others[0] ?? null;
}

const MAX_UNDO = 20;

/** The parts of the record that differ, as they were before. */
const changedParts = (before: PickListRecord, after: PickListRecord): Partial<PickListRecord> =>
  Object.fromEntries(
    Object.entries(before).filter(([part, value]) => after[part as keyof PickListRecord] !== value)
  );

/** Remembers a change for Undo. The history is the same one if nothing changed. */
export function addToHistory(
  history: PickListChange[],
  label: string,
  before: PickListRecord,
  after: PickListRecord
): PickListChange[] {
  const changed = changedParts(before, after);
  if (Object.keys(changed).length === 0) return history;
  return [...history, { label, before: changed }].slice(-MAX_UNDO);
}

export function loadPickLists(eventKey: string): SavedPickLists {
  const empty = createRecord();
  try {
    const saved = JSON.parse(localStorage.getItem(pickListKey(eventKey)) ?? '{}');
    const { lists, selection } = saved.record ?? {};
    return {
      record: {
        ...empty,
        ...saved.record,
        lists: lists?.[0]?.id === MAIN_LIST_ID ? lists : empty.lists,
        selection: Array.isArray(selection?.alliances) ? selection : empty.selection,
      },
      history: Array.isArray(saved.history) ? saved.history : [],
    };
  } catch {
    // Damaged data.
    return { record: empty, history: [] };
  }
}

/** Throws if the browser's storage is full. */
export function savePickLists(eventKey: string, saved: SavedPickLists): void {
  localStorage.setItem(pickListKey(eventKey), JSON.stringify(saved));
}

export interface FormedAlliance {
  number: number;
  /** The captain and then the picks. */
  teams: number[];
}

/** The event's alliances that have a captain and at least one pick. */
export const loadFormedAlliances = (eventKey: string): FormedAlliance[] =>
  loadPickLists(eventKey).record.selection.alliances.flatMap((teams, index) =>
    teams[0] && teams[1]
      ? [{ number: index + 1, teams: teams.filter(team => team !== null) as number[] }]
      : []
  );
