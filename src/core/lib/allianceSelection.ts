/**
 * The rules of alliance selection: whose turn it is, and what each pick, decline and correction does.
 * Every function returns a new selection, or the same one if nothing changed.
 */

export type Round = 1 | 2 | 3;

/** One place in the alliance table. Alliances count from 1. Pick 0 is the captain. */
export interface Spot {
  alliance: number;
  pick: 0 | Round;
}

export interface Turn {
  round: Round;
  alliance: number;
}

/** A captain and up to three picks. Null is an open spot. */
export type AllianceTeams = readonly [
  captain: number | null,
  pick1: number | null,
  pick2: number | null,
  pick3: number | null,
];

export interface AllianceSelection {
  /** Alliance 1 comes first. */
  alliances: readonly AllianceTeams[];
  /** Null once every round is done. */
  turn: Turn | null;
  hasThirdRound: boolean;
  /** These can't be invited again, but can still be captains. */
  declined: readonly number[];
  /** The last pick, for as long as it can be turned into a decline. */
  latestPick: {
    team: number;
    spot: Spot;
    before: Pick<AllianceSelection, 'alliances' | 'turn'>;
  } | null;
}

export const MAX_ALLIANCES = 8;

const EMPTY: AllianceTeams = [null, null, null, null];

export const createSelection = (allianceCount = MAX_ALLIANCES): AllianceSelection => ({
  alliances: Array.from({ length: allianceCount }, () => EMPTY),
  turn: { round: 1, alliance: 1 },
  hasThirdRound: false,
  declined: [],
  latestPick: null,
});

export const teamAt = ({ alliances }: Pick<AllianceSelection, 'alliances'>, spot: Spot) =>
  alliances[spot.alliance - 1]?.[spot.pick] ?? null;

export function findTeam(
  { alliances }: Pick<AllianceSelection, 'alliances'>,
  team: number
): Spot | null {
  for (const [index, teams] of alliances.entries()) {
    const pick = teams.indexOf(team);
    if (pick >= 0) return { alliance: index + 1, pick: pick as Spot['pick'] };
  }
  return null;
}

const isSameSpot = (a: Spot, b: Spot) => a.alliance === b.alliance && a.pick === b.pick;

const withTeamAt = (
  alliances: readonly AllianceTeams[],
  spot: Spot,
  team: number | null
): readonly AllianceTeams[] =>
  alliances.map((teams, index) =>
    index === spot.alliance - 1
      ? (teams.map((old, pick) => (pick === spot.pick ? team : old)) as unknown as AllianceTeams)
      : teams
  );

/** Alliance 1 picks first in rounds 1 and 3, and last in round 2. */
function pickOrder(round: Round, allianceCount: number): number[] {
  const order = Array.from({ length: allianceCount }, (_, index) => index + 1);
  return round === 2 ? order.reverse() : order;
}

const lastRound = ({ hasThirdRound }: AllianceSelection): Round => (hasThirdRound ? 3 : 2);
const currentRound = (selection: AllianceSelection): Round =>
  selection.turn?.round ?? lastRound(selection);

/**
 * The first open pick after `alliance` in this round. Alliances that were skipped come after the
 * others, and then the next round.
 */
function findTurn(selection: AllianceSelection, round: Round, after?: number): Turn | null {
  const order = pickOrder(round, selection.alliances.length);
  const start = after === undefined ? 0 : order.indexOf(after) + 1;
  const alliance = [...order.slice(start), ...order.slice(0, start)].find(
    candidate => teamAt(selection, { alliance: candidate, pick: round }) === null
  );
  if (alliance !== undefined) return { round, alliance };
  return round < lastRound(selection) ? findTurn(selection, (round + 1) as Round) : null;
}

/** Where the next team goes. In round 1, an alliance gets its captain before its pick. */
export function nextSpot(selection: AllianceSelection): Spot | null {
  const { turn } = selection;
  if (!turn) return null;
  const captain: Spot = { alliance: turn.alliance, pick: 0 };
  if (turn.round === 1 && teamAt(selection, captain) === null) return captain;
  return { alliance: turn.alliance, pick: turn.round };
}

/** Whether one tap on this team should put it in the next spot. */
export function canTakeNextSpot(selection: AllianceSelection, team: number): boolean {
  const next = nextSpot(selection);
  if (!next) return false;
  const current = findTeam(selection, team);
  if (next.pick === 0) return current === null;
  if (selection.declined.includes(team)) return false;
  return (
    current === null ||
    // An alliance can invite the captain of one below it.
    (next.pick === 1 && current.pick === 0 && current.alliance > next.alliance)
  );
}

/**
 * What tapping an open spot does. If that alliance picks later in this round, the ones in between
 * were skipped and it's choosing now. Otherwise the next team goes there without changing the turn.
 */
export function chooseSpot(
  selection: AllianceSelection,
  spot: Spot
): { selection: AllianceSelection; filling: Spot | null } {
  const next = nextSpot(selection);
  if (next && isSameSpot(next, spot)) return { selection, filling: null };
  const { turn } = selection;
  if (turn && spot.pick === turn.round && teamAt(selection, spot) === null) {
    const order = pickOrder(turn.round, selection.alliances.length);
    if (order.indexOf(spot.alliance) > order.indexOf(turn.alliance)) {
      const moved: Turn = { round: turn.round, alliance: spot.alliance };
      return { selection: { ...selection, turn: moved, latestPick: null }, filling: null };
    }
  }
  return { selection, filling: spot };
}

/** Captains below a picked captain move up, until the first open spot. */
function moveCaptainsUp(alliances: readonly AllianceTeams[], picked: number) {
  let result = alliances;
  for (let alliance = picked; alliance < alliances.length; alliance += 1) {
    const captain = teamAt({ alliances: result }, { alliance: alliance + 1, pick: 0 });
    if (captain === null) break;
    result = withTeamAt(result, { alliance, pick: 0 }, captain);
    result = withTeamAt(result, { alliance: alliance + 1, pick: 0 }, null);
  }
  return result;
}

/**
 * Puts a team in the next spot, or in `filling` to fill or correct another one. It leaves the spot it
 * was in, so a team is never in two alliances.
 */
export function placeTeam(
  selection: AllianceSelection,
  team: number,
  filling: Spot | null = null
): AllianceSelection {
  const spot = filling ?? nextSpot(selection);
  if (!spot || spot.alliance > selection.alliances.length) return selection;
  const from = findTeam(selection, team);
  if (from && isSameSpot(from, spot)) return selection;

  let { alliances } = selection;
  if (from) {
    alliances = withTeamAt(alliances, from, null);
    const isCaptainPicked = from.pick === 0 && spot.pick === 1 && from.alliance > spot.alliance;
    if (isCaptainPicked) alliances = moveCaptainsUp(alliances, from.alliance);
  }
  alliances = withTeamAt(alliances, spot, team);

  const isPick = spot.pick !== 0;
  const placed: AllianceSelection = {
    ...selection,
    alliances,
    declined: isPick ? selection.declined.filter(other => other !== team) : selection.declined,
    latestPick: isPick
      ? { team, spot, before: { alliances: selection.alliances, turn: selection.turn } }
      : null,
  };
  // This also covers a pick that was filled in before its captain.
  const { turn } = placed;
  const isTurnDone =
    turn !== null && teamAt(placed, { alliance: turn.alliance, pick: turn.round }) !== null;
  return isTurnDone ? { ...placed, turn: findTurn(placed, turn.round, turn.alliance) } : placed;
}

/** Opens a team's spot. If it was picked in this round, its alliance chooses again. */
export function removeTeam(selection: AllianceSelection, team: number): AllianceSelection {
  const spot = findTeam(selection, team);
  if (!spot) return selection;
  const round = currentRound(selection);
  return {
    ...selection,
    alliances: withTeamAt(selection.alliances, spot, null),
    turn: spot.pick === round ? { round, alliance: spot.alliance } : selection.turn,
    latestPick: null,
  };
}

/** Marks a team that turned down an invitation. If it was just picked, that pick is taken back. */
export function declineTeam(selection: AllianceSelection, team: number): AllianceSelection {
  const { latestPick } = selection;
  let result = selection;
  if (latestPick?.team === team) {
    const { spot, before } = latestPick;
    const round = before.turn?.round ?? lastRound(selection);
    // Without a team to go back to, its alliance chooses again, even if it had been skipped.
    const choosesAgain = spot.pick === round && teamAt(before, spot) === null;
    result = {
      ...selection,
      alliances: before.alliances,
      turn: choosesAgain ? { round, alliance: spot.alliance } : before.turn,
    };
  } else if (findTeam(selection, team)?.pick) {
    result = removeTeam(selection, team);
  }
  if (result === selection && selection.declined.includes(team)) return selection;
  return {
    ...result,
    declined: [...selection.declined.filter(other => other !== team), team],
    latestPick: null,
  };
}

export const undoDecline = (selection: AllianceSelection, team: number): AllianceSelection =>
  selection.declined.includes(team)
    ? { ...selection, declined: selection.declined.filter(other => other !== team) }
    : selection;

export function startThirdRound(selection: AllianceSelection): AllianceSelection {
  if (selection.hasThirdRound) return selection;
  const started: AllianceSelection = { ...selection, hasThirdRound: true };
  return started.turn ? started : { ...started, turn: findTurn(started, 3), latestPick: null };
}

/** Small events have fewer alliances. Teams in an alliance that goes away are available again. */
export function setAllianceCount(selection: AllianceSelection, count: number): AllianceSelection {
  if (count === selection.alliances.length || count < 1 || count > MAX_ALLIANCES) return selection;
  const resized: AllianceSelection = {
    ...selection,
    alliances: Array.from({ length: count }, (_, index) => selection.alliances[index] ?? EMPTY),
    latestPick: null,
  };
  const { turn } = selection;
  if (turn && turn.alliance <= count) return resized;
  return { ...resized, turn: findTurn(resized, turn?.round ?? 1) };
}

/** How many picks come before this alliance's next one. Null if it has none left. */
export function picksBefore(selection: AllianceSelection, alliance: number): number | null {
  let rest = selection;
  for (let count = 0; rest.turn; count += 1) {
    const { round, alliance: choosing } = rest.turn;
    if (choosing === alliance) return count;
    // Any number will do, because only open spots matter here.
    const alliances = withTeamAt(rest.alliances, { alliance: choosing, pick: round }, -1);
    rest = { ...rest, alliances };
    rest = { ...rest, turn: findTurn(rest, round, choosing) };
  }
  return null;
}
