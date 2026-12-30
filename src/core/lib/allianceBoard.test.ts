import {
  createSelection,
  declineTeam,
  placeTeam,
  type AllianceTeams,
} from '@/core/lib/allianceSelection';
import type { PickListStat } from '@/core/lib/pickListStats';
import type { PickListRecord } from '@/core/lib/pickListStorage';
import type { TeamStats } from '@/core/types/team-stats';
import { describe, expect, it } from 'vitest';
import { availableTeams, describeTurn, needsFor, ordinal } from './allianceBoard';

const fuel: PickListStat = {
  key: 'totalPoints',
  label: 'Avg. fuel',
  isPercentage: false,
  lowerIsBetter: false,
};
const cycle: PickListStat = {
  key: 'teleop.cycleTime',
  label: 'Cycle time',
  isPercentage: false,
  lowerIsBetter: true,
};

/** The design brief's sample data: fuel, breakdowns and no-shows. */
const LEFT: Record<number, [number, number, number]> = {
  3006: [14, 2, 0],
  4002: [21, 0, 0],
  4000: [18, 3, 1],
  3004: [33, 0, 0],
  4001: [27, 1, 0],
  4003: [9, 0, 0],
  4004: [25, 4, 2],
  3007: [30, 1, 0],
};
const TAKEN: AllianceTeams[] = [
  [1002, 1000, null, null],
  [1001, 2001, null, null],
  [2000, 2002, 2007, null],
  [2006, 3010, 3003, null],
  [2003, 3000, 2004, null],
  [3008, 2005, 3012, null],
  [3009, 4006, 3001, null],
  [3002, 3011, 3005, null],
];
const stats = (teamNumber: number) => {
  const [totalPoints, brokeDownCount, noShowCount] = LEFT[teamNumber] ?? [40, 0, 0];
  const teleop = { cycleTime: 100 - totalPoints };
  return {
    teamNumber,
    matchCount: 10,
    totalPoints,
    brokeDownCount,
    noShowCount,
    teleop,
  } as unknown as TeamStats;
};
const teams = [...Object.keys(LEFT).map(Number), ...(TAKEN.flat().filter(Boolean) as number[])].map(
  team => ({ team, stats: stats(team) })
);
const sample: PickListRecord = {
  eventKey: '2027test',
  lists: [
    {
      id: 'main',
      name: 'Primary Pick List',
      role: null,
      teams: [1000, 1001, 2001, 2000, 2002, 2006, 3010, 2003],
    },
    { id: 'd', name: 'Defense', role: 'defense', teams: [3006, 3001, 4002, 4000] },
  ],
  selection: {
    ...createSelection(),
    alliances: TAKEN,
    turn: { round: 2, alliance: 2 },
    declined: [3007],
  },
  notes: {},
  doNotPick: [4004],
  backups: [],
};
const needs = needsFor(sample.lists, [fuel, cycle]);
const order = (key: string, record = sample) =>
  availableTeams(record, teams, needs.find(need => need.key === key)!, fuel);
const numbers = (key: string, record = sample) => order(key, record).map(({ team }) => team);

describe('available teams', () => {
  it('follows the need, with teams to avoid at the end', () => {
    expect(numbers('d')).toEqual([3006, 4002, 4000, 3004, 4001, 4003, 4004, 3007]);
    expect(numbers('totalPoints')).toEqual([3004, 4001, 4002, 4000, 3006, 4003, 4004, 3007]);
    expect(numbers('teleop.cycleTime')).toEqual([3004, 4001, 4002, 4000, 3006, 4003, 4004, 3007]);
    expect(numbers('reliable')).toEqual([3004, 4002, 4003, 4001, 3006, 4000, 4004, 3007]);
    expect(order('d').map(({ rank }) => rank)).toEqual([1, 3, 4, null, null, null, null, null]);
  });

  it('puts what is left of the main list first, whatever the need', () => {
    const selection = placeTeam(sample.selection, 3004, { alliance: 4, pick: 1 });
    const [first] = order('d', { ...sample, selection });
    expect(first).toMatchObject({ team: 3010, group: 'main', rank: 7 });
  });

  it('includes main list captains only while they can be picked', () => {
    const alliances = TAKEN.map(
      ([captain], index): AllianceTeams => [captain, index === 0 ? 1000 : null, null, null]
    );
    const selection = { ...createSelection(), alliances, turn: { round: 1 as const, alliance: 2 } };
    const main = order('d', { ...sample, selection }).filter(({ group }) => group === 'main');
    expect(main.map(({ team, captainOf }) => [team, captainOf])).toEqual([
      [2001, null],
      [2000, 3],
      [2002, null],
      [2006, 4],
      [3010, null],
      [2003, 5],
    ]);
    const declined = declineTeam(selection, 2000);
    expect(numbers('d', { ...sample, selection: declined })).not.toContain(2000);
  });

  it('lists teams nobody has scouted after the ones with stats', () => {
    const more = [{ team: 7, stats: undefined }, ...teams];
    for (const key of ['totalPoints', 'reliable']) {
      const need = needs.find(candidate => candidate.key === key)!;
      const rest = availableTeams(sample, more, need, fuel).filter(({ group }) => group === 'rest');
      expect(rest.at(-1)!.team).toBe(7);
    }
  });
});

it('offers the role lists, then the stats, then reliable teams', () => {
  expect(needs.map(({ label }) => label)).toEqual([
    'Defense, from your list',
    'Best Avg. fuel',
    'Lowest Cycle time',
    'Reliable, fewest breakdowns',
  ]);
});

describe('the turn', () => {
  const say = (selection = sample.selection, myTeam: number | null = 1002) =>
    describeTurn(selection, myTeam, null, order('d', { ...sample, selection }));

  it('counts down to the user, as a captain or as a pick', () => {
    expect(say()).toMatchObject({
      title: 'Alliance 2 is choosing',
      detail: '1 pick before yours',
      tone: 'theirs',
    });
    expect(say(undefined, 1000).detail).toBe('1 pick before yours');
    expect(say(undefined, 2007).detail).toBe('Your alliance is full');
    expect(say(undefined, null).detail).toBe('Round 2');
    expect(say(undefined, 9999).detail).toBe('Round 2');
  });

  it("points out a main list team on the user's turn", () => {
    const mine = placeTeam(sample.selection, 4001);
    expect(say(mine)).toMatchObject({
      title: 'Your turn',
      detail: 'Last pick of round 2',
      call: null,
    });
    const left = placeTeam(mine, 3004, { alliance: 4, pick: 1 });
    expect(say(left)).toMatchObject({ detail: '3010 is still available', call: 3010 });
    expect(say(left, 1000).call).toBe(3010);
    expect(say(left, 2000)).toMatchObject({ title: 'Alliance 1 is choosing', call: null });
  });

  it('asks for a captain, a correction, or nothing', () => {
    expect(say(createSelection()).title).toBe('Who is captain of Alliance 1?');
    const filling = { alliance: 4, pick: 2 } as const;
    expect(describeTurn(sample.selection, 1002, filling, [])).toMatchObject({
      detail: 'For Alliance 4, Pick 2',
      tone: 'filling',
    });
    const done = placeTeam(placeTeam(sample.selection, 4001), 3006);
    expect(say(done)).toMatchObject({ title: 'All picks made', tone: 'done' });
  });
});

it('writes places in a list', () => {
  expect([1, 2, 3, 4, 11, 12, 13, 21, 102].map(ordinal)).toEqual(
    '1st 2nd 3rd 4th 11th 12th 13th 21st 102nd'.split(' ')
  );
});
