import { describe, expect, it } from 'vitest';
import {
  canTakeNextSpot,
  chooseSpot,
  createSelection,
  declineTeam,
  findTeam,
  nextSpot,
  picksBefore,
  placeTeam,
  removeTeam,
  setAllianceCount,
  startThirdRound,
  undoDecline,
  type AllianceSelection,
  type AllianceTeams,
  type Spot,
} from './allianceSelection';

const tap = (selection: AllianceSelection, ...teams: number[]) =>
  teams.reduce((current, team) => placeTeam(current, team), selection);

/** Taps an open spot and then a team, as the list holder would. */
const tapSpotThen = (start: AllianceSelection, spot: Spot, team: number) => {
  const { selection, filling } = chooseSpot(start, spot);
  return placeTeam(selection, team, filling);
};

const captainsOf = ({ alliances }: AllianceSelection) => alliances.map(([captain]) => captain);

const withAlliances = (
  alliances: AllianceTeams[],
  turn: AllianceSelection['turn']
): AllianceSelection => ({ ...createSelection(alliances.length), alliances, turn });

/** The design brief's sample: round 2, and alliance 2 is choosing. */
const sample: AllianceSelection = {
  ...withAlliances(
    [
      [1002, 1000, null, null],
      [1001, 2001, null, null],
      [2000, 2002, 2007, null],
      [2006, 3010, 3003, null],
      [2003, 3000, 2004, null],
      [3008, 2005, 3012, null],
      [3009, 4006, 3001, null],
      [3002, 3011, 3005, null],
    ],
    { round: 2, alliance: 2 }
  ),
  declined: [3007],
};

/** Round 1 with every captain filled in. Alliance 2 is choosing. */
const captainsSet = withAlliances(
  [
    [1002, 1000, null, null],
    [1001, null, null, null],
    [2000, null, null, null],
    [2006, null, null, null],
    [2003, null, null, null],
    [3008, null, null, null],
    [3009, null, null, null],
    [3002, null, null, null],
  ],
  { round: 1, alliance: 2 }
);

describe('turn order', () => {
  it('sets each captain as its alliance comes up, and then its pick', () => {
    let selection = createSelection();
    expect(nextSpot(selection)).toEqual({ alliance: 1, pick: 0 });
    selection = tap(selection, 1002);
    expect(nextSpot(selection)).toEqual({ alliance: 1, pick: 1 });
    selection = tap(selection, 1000);
    expect(nextSpot(selection)).toEqual({ alliance: 2, pick: 0 });
    expect(selection.alliances[0]).toEqual([1002, 1000, null, null]);
  });

  it('moves on when a pick is filled in before its captain', () => {
    const after = tapSpotThen(createSelection(), { alliance: 1, pick: 1 }, 1000);
    expect(after.alliances[0]).toEqual([null, 1000, null, null]);
    expect(nextSpot(after)).toEqual({ alliance: 2, pick: 0 });
  });

  it('goes up in round 1, down in round 2, and up again in round 3', () => {
    let selection = createSelection(3);
    const choosing: string[] = [];
    let team = 1;
    const finish = () => {
      while (selection.turn) {
        const spot = nextSpot(selection)!;
        if (spot.pick) choosing.push(`${spot.pick}:${spot.alliance}`);
        selection = tap(selection, team++);
      }
    };
    finish();
    expect(choosing).toEqual(['1:1', '1:2', '1:3', '2:3', '2:2', '2:1']);
    selection = startThirdRound(selection);
    finish();
    expect(choosing.slice(6)).toEqual(['3:1', '3:2', '3:3']);
    expect(selection.alliances.flat()).not.toContain(null);
  });

  it('ignores a tap once every round is done', () => {
    const done = tap(sample, 4001, 3006);
    expect(done.turn).toBeNull();
    expect(canTakeNextSpot(done, 4002)).toBe(false);
    expect(tap(done, 4002)).toBe(done);
  });

  it('counts the picks before an alliance chooses', () => {
    expect(picksBefore(sample, 1)).toBe(1);
    expect(picksBefore(sample, 2)).toBe(0);
    expect(picksBefore(sample, 3)).toBeNull();
    expect(picksBefore(startThirdRound(sample), 3)).toBe(4);
    expect(picksBefore(captainsSet, 1)).toBe(14);
  });

  it('works with fewer than 8 alliances', () => {
    for (const count of [6, 7]) {
      let selection = createSelection(count);
      for (let team = 1; team <= count * 2; team += 1) selection = tap(selection, team);
      expect(selection.turn).toEqual({ round: 2, alliance: count });
    }
  });
});

describe('a skipped alliance', () => {
  // Alliance 2 ran out of time, so alliance 3 is choosing.
  const skipped = chooseSpot(captainsSet, { alliance: 3, pick: 1 });

  it('leaves the turn with the alliance that was tapped', () => {
    expect(skipped.filling).toBeNull();
    const after = tap(skipped.selection, 2001);
    expect(findTeam(after, 2001)).toEqual({ alliance: 3, pick: 1 });
    // One more tap has to go to alliance 4, not back to the one that was skipped.
    expect(findTeam(tap(after, 3010), 3010)).toEqual({ alliance: 4, pick: 1 });
  });

  it('can pick when it is ready, without changing who is next', () => {
    const after = tapSpotThen(tap(skipped.selection, 2001), { alliance: 2, pick: 1 }, 2002);
    expect(findTeam(after, 2002)).toEqual({ alliance: 2, pick: 1 });
    expect(after.turn).toEqual({ round: 1, alliance: 4 });
  });

  it('gets its turn at the end of the round', () => {
    const after = tap(skipped.selection, 1, 2, 3, 4, 5, 6);
    expect(after.turn).toEqual({ round: 1, alliance: 2 });
    expect(tap(after, 7).turn).toEqual({ round: 2, alliance: 8 });
  });

  it('chooses again right away if its team declines', () => {
    const picked = tapSpotThen(tap(skipped.selection, 2001), { alliance: 2, pick: 1 }, 2002);
    const declined = declineTeam(picked, 2002);
    expect(declined.turn).toEqual({ round: 1, alliance: 2 });
    expect(tap(declined, 3010).turn).toEqual({ round: 1, alliance: 4 });
  });

  it('works going down in round 2', () => {
    const { selection, filling } = chooseSpot(sample, { alliance: 1, pick: 2 });
    expect(filling).toBeNull();
    expect(tap(selection, 3006).turn).toEqual({ round: 2, alliance: 2 });
  });
});

describe('picking a captain', () => {
  it('moves the captains below up and opens the last spot', () => {
    expect(canTakeNextSpot(captainsSet, 2000)).toBe(true);
    const after = tap(captainsSet, 2000);
    expect(after.alliances[1]).toEqual([1001, 2000, null, null]);
    expect(captainsOf(after)).toEqual([1002, 1001, 2006, 2003, 3008, 3009, 3002, null]);
    expect(after.turn).toEqual({ round: 1, alliance: 3 });
  });

  it('stops at the first open spot when only some captains are filled in', () => {
    const some = withAlliances(
      [
        [1002, null, null, null],
        [1001, null, null, null],
        [2000, null, null, null],
        [null, null, null, null],
        [2003, null, null, null],
      ],
      { round: 1, alliance: 1 }
    );
    expect(captainsOf(tap(some, 1001))).toEqual([1002, 2000, null, null, 2003]);
  });

  it('only allows captains of alliances below', () => {
    expect(canTakeNextSpot(captainsSet, 1002)).toBe(false);
    expect(canTakeNextSpot(captainsSet, 1001)).toBe(false);
    expect(canTakeNextSpot(captainsSet, 1000)).toBe(false);
    expect(canTakeNextSpot(sample, 2003)).toBe(false);
  });

  it('puts every captain back when the captain declines', () => {
    const after = declineTeam(tap(captainsSet, 2000), 2000);
    expect(after.alliances).toEqual(captainsSet.alliances);
    expect(after.turn).toEqual(captainsSet.turn);
    expect(after.declined).toEqual([2000]);
    expect(canTakeNextSpot(after, 2000)).toBe(false);
  });
});

describe('declining', () => {
  it('takes back the pick and returns the turn', () => {
    const after = declineTeam(tap(sample, 4001), 4001);
    expect(after.alliances).toEqual(sample.alliances);
    expect(after.turn).toEqual(sample.turn);
    expect(after.declined).toEqual([3007, 4001]);
  });

  it('returns the turn when the last pick of all declines', () => {
    const after = declineTeam(tap(sample, 4001, 3006), 3006);
    expect(after.turn).toEqual({ round: 2, alliance: 1 });
  });

  it('works for an earlier pick, and for a team that was never added', () => {
    const earlier = declineTeam(tap(sample, 4001), 2007);
    expect(findTeam(earlier, 2007)).toBeNull();
    expect(earlier.turn).toEqual({ round: 2, alliance: 3 });
    const available = declineTeam(sample, 4002);
    expect(available.declined).toEqual([3007, 4002]);
    expect(available.turn).toEqual(sample.turn);
  });

  it('leaves a captain where it is, and still lets the team become one', () => {
    expect(declineTeam(captainsSet, 2000).alliances).toEqual(captainsSet.alliances);
    const declined = declineTeam(createSelection(), 2000);
    expect(canTakeNextSpot(declined, 2000)).toBe(true);
    const captain = tap(declined, 2000);
    expect(captain.declined).toEqual([2000]);
  });

  it('can be undone', () => {
    expect(canTakeNextSpot(sample, 3007)).toBe(false);
    expect(canTakeNextSpot(undoDecline(sample, 3007), 3007)).toBe(true);
  });
});

describe('correcting', () => {
  it('replaces a pick without changing the turn', () => {
    const after = tapSpotThen(sample, { alliance: 4, pick: 2 }, 3004);
    expect(after.alliances[3]).toEqual([2006, 3010, 3004, null]);
    expect(findTeam(after, 3003)).toBeNull();
    expect(after.turn).toEqual(sample.turn);
  });

  it('moves a captain out of the captain spot, so it is never in two alliances', () => {
    // Alliance 1 picked 2000, the captain of alliance 3, but 1000 was recorded.
    const later = tap(captainsSet, 2001, 2002);
    const after = tapSpotThen(later, { alliance: 1, pick: 1 }, 2000);
    expect(after.alliances[0]).toEqual([1002, 2000, null, null]);
    expect(captainsOf(after)).toEqual([1002, 1001, 2006, 2003, 3008, 3009, 3002, null]);
    // Picks stay with their alliance number.
    expect(after.alliances[2]).toEqual([2006, 2002, null, null]);
    expect(findTeam(after, 1000)).toBeNull();
  });

  it('moves a team that was put in the wrong alliance', () => {
    const after = tapSpotThen(sample, { alliance: 1, pick: 2 }, 4001);
    expect(findTeam(after, 4001)).toEqual({ alliance: 1, pick: 2 });
    const moved = placeTeam(sample, 2007, { alliance: 4, pick: 2 });
    expect(moved.alliances[2]).toEqual([2000, 2002, null, null]);
    expect(moved.alliances[3]).toEqual([2006, 3010, 2007, null]);
  });

  it('clears the mark when a declined team turns out to have accepted', () => {
    const after = tapSpotThen(sample, { alliance: 4, pick: 2 }, 3007);
    expect(findTeam(after, 3007)).toEqual({ alliance: 4, pick: 2 });
    expect(after.declined).toEqual([]);
  });

  it('puts the earlier team back when the corrected one declines', () => {
    const corrected = tapSpotThen(sample, { alliance: 4, pick: 2 }, 3004);
    const after = declineTeam(corrected, 3004);
    expect(after.alliances).toEqual(sample.alliances);
    expect(after.turn).toEqual(sample.turn);
  });

  it('gives the turn back when a pick from this round is removed', () => {
    const removed = removeTeam(sample, 3001);
    expect(removed.turn).toEqual({ round: 2, alliance: 7 });
    expect(tap(removed, 3004).turn).toEqual({ round: 2, alliance: 2 });
    expect(removeTeam(sample, 3010).turn).toEqual(sample.turn);
  });
});

describe('changing the number of alliances', () => {
  it('frees the teams in the ones that go away', () => {
    const smaller = setAllianceCount(sample, 7);
    expect(smaller.alliances).toHaveLength(7);
    expect(findTeam(smaller, 3011)).toBeNull();
    expect(smaller.turn).toEqual(sample.turn);
  });

  it('moves the turn if its alliance goes away', () => {
    const roundTwo = withAlliances(
      [
        [1, 2, null, null],
        [3, 4, null, null],
        [5, 6, null, null],
      ],
      { round: 2, alliance: 3 }
    );
    expect(setAllianceCount(roundTwo, 2).turn).toEqual({ round: 2, alliance: 2 });
  });

  it('asks a new alliance to pick after the others are done', () => {
    const done = tap(sample, 4001, 3006);
    const smaller = setAllianceCount(done, 7);
    expect(smaller.turn).toBeNull();
    expect(nextSpot(setAllianceCount(smaller, 8))).toEqual({ alliance: 8, pick: 0 });
  });
});

it('never puts a team in two alliances, whatever is tapped', () => {
  let seed = 7;
  const random = (max: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % max;
  };
  for (let run = 0; run < 100; run += 1) {
    let selection = createSelection(6 + random(3));
    for (let step = 0; step < 80; step += 1) {
      const team = 1 + random(40);
      const spot: Spot = {
        alliance: 1 + random(selection.alliances.length),
        pick: random(selection.hasThirdRound ? 4 : 3) as Spot['pick'],
      };
      const action = random(10);
      if (action < 5) {
        if (canTakeNextSpot(selection, team)) selection = tap(selection, team);
      } else if (action < 7) selection = tapSpotThen(selection, spot, team);
      else if (action === 7) selection = declineTeam(selection, team);
      else if (action === 8) selection = removeTeam(selection, team);
      else if (random(20) === 0) selection = startThirdRound(selection);

      const teams = selection.alliances.flat().filter(other => other !== null);
      expect(new Set(teams).size).toBe(teams.length);
      const next = nextSpot(selection);
      if (next) expect(selection.alliances[next.alliance - 1]![next.pick]).toBeNull();
    }
  }
});
