/** A robot is broken down while it's on the field but can't drive. See `useBrokenDown`. */
export type BrokenDownPhase = 'auto' | 'teleop';

export interface DownPeriod {
  phase: BrokenDownPhase;
  start: number;
  /** Null while the robot is still down. */
  end: number | null;
  /** It was already down before this: in auto, or before the scout came back from endgame. */
  continuedFrom?: 'auto' | 'endgame';
  /** Still down when the scout left teleop. */
  untilEndOfMatch?: boolean;
}

export const BROKEN_DOWN_STORAGE_KEY = 'brokenDownPeriods';

export const isDown = (periods: DownPeriod[]): boolean => periods.some(p => p.end === null);

const close = (periods: DownPeriod[], now: number, extra?: Partial<DownPeriod>): DownPeriod[] =>
  periods.map(p => (p.end === null ? { ...p, end: now, ...extra } : p));

/** The Broken Down button. Press when the robot stops, and again if it starts driving. */
export const toggleDown = (
  periods: DownPeriod[],
  phase: BrokenDownPhase,
  now = Date.now()
): DownPeriod[] =>
  isDown(periods) ? close(periods, now) : [...periods, { phase, start: now, end: null }];

/** Call when a scoring page opens. A robot that was down stays down. */
export function enterPhase(
  periods: DownPeriod[],
  phase: BrokenDownPhase,
  now = Date.now()
): DownPeriod[] {
  // Going back to auto doesn't turn back time, so teleop time stays teleop time.
  if (phase === 'auto') return periods;
  const open = periods.find(p => p.end === null);
  if (open?.phase === 'auto') {
    return [...close(periods, now), { phase, start: now, end: null, continuedFrom: 'auto' }];
  }
  if (!open && periods.at(-1)?.untilEndOfMatch) {
    return [...periods, { phase, start: now, end: null, continuedFrom: 'endgame' }];
  }
  return periods;
}

/** Call when the scout leaves teleop, so time spent on the endgame form isn't counted. */
export const endMatch = (periods: DownPeriod[], now = Date.now()): DownPeriod[] =>
  close(periods, now, { untilEndOfMatch: true });

/** Undo one press. `before` is the list from just before it. */
export const undoToggle = (
  periods: DownPeriod[],
  before: DownPeriod[],
  phase: BrokenDownPhase
): DownPeriod[] => [
  ...before.filter(p => p.phase === phase),
  // Undoing a breakdown in auto also removes what it carried into teleop.
  ...periods.filter(p => p.phase !== phase && !(phase === 'auto' && p.continuedFrom === 'auto')),
];

/** What is saved with a match for one phase. The duration is in milliseconds. */
export function downTotals(periods: DownPeriod[], phase: BrokenDownPhase) {
  const mine = periods.filter(p => p.phase === phase && p.end !== null);
  return {
    brokenDownCount: mine.filter(p => p.continuedFrom !== 'endgame').length,
    brokenDownDuration: mine.reduce((sum, p) => sum + (p.end! - p.start), 0),
  };
}

/** Whether the robot broke down in a saved match. Counts the match once, however often it did. */
export function didBreakDown(entry: { gameData?: unknown }): boolean {
  const gameData = entry.gameData as
    | Partial<Record<BrokenDownPhase, { brokenDownCount?: unknown } | undefined>>
    | undefined;
  return [gameData?.auto, gameData?.teleop].some(phase => Number(phase?.brokenDownCount) > 0);
}

export function loadDownPeriods(): DownPeriod[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(BROKEN_DOWN_STORAGE_KEY) ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export function saveDownPeriods(periods: DownPeriod[]): void {
  localStorage.setItem(BROKEN_DOWN_STORAGE_KEY, JSON.stringify(periods));
}
