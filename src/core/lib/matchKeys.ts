/** Kinds of matches a scout can pick. Semifinals are single matches, numbered 1 to 13. */
export type MatchType = 'qm' | 'sf' | 'f';

const LABELS: Record<MatchType, string> = { qm: 'Qual', sf: 'Semi', f: 'Final' };

/** The Blue Alliance's name for a match, without the event: qm24, sf3m1 or f1m2. */
export function buildMatchKey(matchType: MatchType, matchNumber: number | string): string {
  const number = Number.parseInt(String(matchNumber), 10) || 0;
  if (matchType === 'sf') return `sf${number}m1`;
  if (matchType === 'f') return `f1m${number}`;
  return `qm${number}`;
}

/** The reverse, with or without the event in front. Null for a match the app has no type for. */
export function parseMatchKey(
  matchKey: string
): { matchType: MatchType; matchNumber: number } | null {
  const key = matchKey.trim().toLowerCase().split('_').at(-1)!;
  const [, qual, semi, final] = /^(?:qm(\d+)|sf(\d+)m1|f1m(\d+))$/.exec(key) ?? [];
  if (qual) return { matchType: 'qm', matchNumber: Number(qual) };
  if (semi) return { matchType: 'sf', matchNumber: Number(semi) };
  if (final) return { matchType: 'f', matchNumber: Number(final) };
  return null;
}

export const matchLabel = (matchType: MatchType, matchNumber: number | string): string =>
  `${LABELS[matchType]} ${matchNumber}`;

export const isMatchType = (value: unknown): value is MatchType =>
  value === 'qm' || value === 'sf' || value === 'f';

export const isMatchNumber = (value: number | string): boolean =>
  /^\d+$/.test(String(value).trim()) && Number(value) > 0;
