import { loadScoutingEntriesByMatch } from '@/core/db/database';
import { buildMatchKey, type MatchType } from './matchKeys';
import { loadSchedule } from './matchScheduleStorage';

/** Made up, so that nobody mistakes them for a real match. */
const PRACTICE_TEAMS = { red: ['0001', '0002', '0003'], blue: ['0004', '0005', '0006'] };

export type Alliance = 'red' | 'blue';

export interface ScoutedTeam {
  team: string;
  alliance: Alliance;
  scoutName: string;
}

export interface LineupSlot {
  team: string;
  /** The scheduled team this one plays for. */
  insteadOf?: string;
  isScouted: boolean;
}

interface LineupMatch {
  eventKey: string;
  matchType: MatchType;
  matchNumber: string;
}

/**
 * The scheduled teams of one alliance. Empty unless this very match is in the schedule, which only
 * has qualification matches. It never falls back to another match.
 */
export function scheduledTeams(
  { eventKey, matchType, matchNumber }: LineupMatch,
  alliance: Alliance,
  isPractice = false
): string[] {
  if (isPractice) return PRACTICE_TEAMS[alliance];
  if (matchType !== 'qm') return [];
  const match = loadSchedule(eventKey).find(({ matchNum }) => matchNum === Number(matchNumber));
  return match?.[`${alliance}Alliance`] ?? [];
}

/** Who was already scouted in this match, newest first. */
export async function loadScoutedTeams(
  { eventKey, matchType, matchNumber }: LineupMatch
): Promise<ScoutedTeam[]> {
  const matchKey = buildMatchKey(matchType, matchNumber);
  const entries = await loadScoutingEntriesByMatch(Number(matchNumber));
  const seen = new Set<string>();
  return entries
    .filter(
      entry =>
        // Qual 3 and Semi 3 have the same number.
        entry.matchKey?.split('_').at(-1) === matchKey &&
        entry.eventKey?.trim().toLowerCase() === eventKey.trim().toLowerCase()
    )
    .sort((a, b) => b.timestamp - a.timestamp)
    .map(entry => ({
      team: String(entry.teamNumber),
      alliance: entry.allianceColor,
      scoutName: entry.scoutName,
    }))
    .filter(({ team, alliance }) => {
      const id = `${alliance} ${team}`;
      return !seen.has(id) && seen.add(id);
    });
}

/**
 * One alliance's teams. Puts a team that was scouted but isn't in the schedule in the place of one that is. It takes
 * this device's own place only if this scout saw it there. Another scout's swap must not change
 * which team this one is watching.
 */
export function fillLineup(
  scheduled: string[],
  scouted: Pick<ScoutedTeam, 'team' | 'scoutName'>[],
  own: { position: number; scoutName: string }
): LineupSlot[] {
  const isScouted = (team: string) => scouted.some(entry => entry.team === team);
  const slots: LineupSlot[] = scheduled.map(team => ({ team, isScouted: isScouted(team) }));
  const ownIndex = own.position - 1;
  for (const { team, scoutName } of scouted) {
    if (scheduled.includes(team)) continue;
    const isOwn = !!own.scoutName && scoutName === own.scoutName;
    const isFree = (index: number) => slots[index]?.isScouted === false;
    const index =
      isOwn && isFree(ownIndex)
        ? ownIndex
        : slots.findIndex((_, candidate) => candidate !== ownIndex && isFree(candidate));
    if (index >= 0) slots[index] = { team, insteadOf: slots[index]!.team, isScouted: true };
  }
  return slots;
}
