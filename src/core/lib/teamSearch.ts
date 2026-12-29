const MAX_TEAMS = 3;
const MAX_DIGITS = 5;

/**
 * Keeps up to three team numbers with one space between them. A phone's number keyboard has no space,
 * so tapping "Compare" adds it there.
 */
export function cleanSearch(value: string): string {
  const numbers = value
    .replace(/\D+/g, ' ')
    .trimStart()
    .split(' ')
    .map(number => number.slice(0, MAX_DIGITS));
  return numbers.slice(0, MAX_TEAMS).join(' ');
}

/** What to type to compare these teams with one more. */
export const searchAfter = (teams: number[]) => teams.map(team => `${team} `).join('');

export interface TeamSearch {
  /** The whole numbers, which the next team is compared with. */
  chosen: number[];
  /** The number still being typed. */
  typed: string;
}

export function readSearch(text: string): TeamSearch {
  const numbers = text.split(' ');
  const typed = numbers.pop()!;
  return { chosen: [...new Set(numbers.map(Number).filter(Boolean))], typed };
}
