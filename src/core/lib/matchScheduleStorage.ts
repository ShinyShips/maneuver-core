import {
  normalizeStoredMatchSchedule,
  type MatchScheduleTransferEntry,
} from './matchScheduleTransfer';
import { setCurrentEvent } from './tba/eventDataUtils';

/**
 * The one saved schedule, and the event it is for. Only this file may touch these keys, so that no
 * page shows one event's teams under another.
 */
const DATA = 'matchData';
const EVENT = 'matchDataEventKey';
export const SCHEDULE_KEYS: readonly string[] = [DATA, EVENT];

export const isSameEvent = (a: string, b: string): boolean =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** Replaces the saved schedule. The event is written last, so a failed save reads as none. */
export function saveSchedule(matches: unknown, eventKey: string): MatchScheduleTransferEntry[] {
  const schedule = normalizeStoredMatchSchedule(matches);
  localStorage.removeItem(EVENT);
  localStorage.setItem(DATA, JSON.stringify(schedule));
  localStorage.setItem(EVENT, eventKey.trim());
  return schedule;
}

/** The schedule for this event. Empty if there is none, or if the saved one is for another event. */
export function loadSchedule(eventKey: string): MatchScheduleTransferEntry[] {
  const savedFor = localStorage.getItem(EVENT);
  if (!eventKey.trim() || !savedFor || !isSameEvent(savedFor, eventKey)) return [];
  try {
    return normalizeStoredMatchSchedule(JSON.parse(localStorage.getItem(DATA) || '[]'));
  } catch {
    return [];
  }
}

/** The saved schedule, whichever event it is for. */
export const loadAnySchedule = (): MatchScheduleTransferEntry[] =>
  loadSchedule(localStorage.getItem(EVENT) ?? '');

export function clearSchedule(): void {
  localStorage.removeItem(DATA);
  localStorage.removeItem(EVENT);
}

/** Run once at startup. A schedule from before events were saved belongs to the selected one. */
export function labelOldSchedule(): void {
  const eventKey = localStorage.getItem('eventKey')?.trim();
  if (eventKey && localStorage.getItem(DATA) && !localStorage.getItem(EVENT)) {
    localStorage.setItem(EVENT, eventKey);
  }
}

function addToEventsList(eventKey: string): void {
  let events: unknown = [];
  try {
    events = JSON.parse(localStorage.getItem('eventsList') || '[]');
  } catch {
    // A damaged list is started again.
  }
  const list = Array.isArray(events) ? events.filter(event => typeof event === 'string') : [];
  if (!list.includes(eventKey)) {
    localStorage.setItem('eventsList', JSON.stringify([...list, eventKey].sort()));
  }
}

/** The selected event, if this is a different one. Null if none is selected. */
export function eventToLeave(eventKey: string): string | null {
  const selected = (localStorage.getItem('eventKey') ?? '').trim();
  return selected && eventKey.trim() && !isSameEvent(selected, eventKey) ? selected : null;
}

/** Selects the event of something that was just received. Returns whether that was a change. */
export function adoptEvent(eventKey: string): boolean {
  const event = eventKey.trim();
  const isChange = !isSameEvent(localStorage.getItem('eventKey') ?? '', event);
  if (isChange) localStorage.setItem('eventKey', event);
  setCurrentEvent(event);
  addToEventsList(event);
  return isChange;
}

/** Saves a schedule that was just loaded or received, and selects its event. */
export function adoptSchedule(
  matches: unknown,
  eventKey: string
): { schedule: MatchScheduleTransferEntry[]; changedEvent: boolean } {
  const schedule = saveSchedule(matches, eventKey);
  return { schedule, changedEvent: adoptEvent(eventKey) };
}
