// See README.md in this directory when switching competition seasons.
import events from './events_2026.json';

export const officialEvents = events;
const names = new Map(events.map(event => [event.key, event.name]));

export function eventDisplayName(key: string): string {
  return names.get(key) ?? key;
}
