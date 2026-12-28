/** The made-up events. Only two teams played at the later ones, to compare a team across events. */
export const DEMO_EVENT_KEY = 'demo';
export const DEMO_EVENT_KEYS: readonly string[] = [
  DEMO_EVENT_KEY,
  'demo-week2',
  'demo-week3',
  'demo-week4',
];

/** Named so that nobody takes them for a teammate, and so that no teammate shares a name. */
export const DEMO_SCOUTS: readonly string[] = [
  'Demo Riley',
  'Demo Alex',
  'Demo Sarah',
  'Demo Marcus',
  'Demo Taylor',
  'Demo Emma',
  'Demo Jordan',
  'Demo Casey',
];

const normalize = (value: string) => value.trim().toLowerCase();

export const isDemoEvent = (eventKey: string): boolean =>
  DEMO_EVENT_KEYS.includes(normalize(eventKey));

/** Remote Sync never sends these profiles. */
export const isDemoScout = (scoutName: string): boolean =>
  DEMO_SCOUTS.some(name => normalize(name) === normalize(scoutName));

/**
 * Whether a match or pit report is made up. Remote Sync never sends it. The names decide this
 * instead of a mark on the record, because sending a record by QR code or file can drop a mark.
 * What a person scouts at the demo event under their own name syncs like at any other event.
 */
export const isDemoRecord = (record: { eventKey: string; scoutName: string }): boolean =>
  isDemoEvent(record.eventKey ?? '') && isDemoScout(record.scoutName ?? '');
