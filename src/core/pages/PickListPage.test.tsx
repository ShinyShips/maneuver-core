import { SidebarProvider } from '@/core/components/ui/sidebar';
import { Toaster } from '@/core/components/ui/sonner';
import { saveScoutingEntries } from '@/core/db/database';
import { createSelection, type AllianceTeams } from '@/core/lib/allianceSelection';
import type { DefensePlay } from '@/core/lib/defense';
import { saveSchedule } from '@/core/lib/matchScheduleStorage';
import { loadPickLists, savePickLists, type PickListRecord } from '@/core/lib/pickListStorage';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PickListPage from './PickListPage';

vi.setConfig({ testTimeout: 20_000 });

const EVENT = '2027test';
const LEFT = [3006, 4002, 4000, 3004, 4001, 4003, 4004, 3007];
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
/** Round 1 with every captain filled in. Alliance 2 is choosing. */
const CAPTAINS = TAKEN.map(
  ([captain, pick], index): AllianceTeams => [captain, index === 0 ? pick : null, null, null]
);

const saved = () => loadPickLists(EVENT).record;
const setUp = (selection: Partial<PickListRecord['selection']> = {}) =>
  savePickLists(EVENT, {
    history: [],
    record: {
      ...saved(),
      lists: [
        {
          id: 'main',
          name: 'Primary Pick List',
          role: null,
          teams: [1000, 1001, 2001, 2000, 2002, 2006, 3010, 2003],
        },
        { id: 'd', name: 'Defense', role: 'defense', teams: [3006, 3001, 4002, 4000] },
      ],
      doNotPick: [4004],
      selection: {
        ...createSelection(),
        alliances: TAKEN,
        turn: { round: 2, alliance: 2 },
        declined: [3007],
        ...selection,
      },
    },
  });

const open = async () => {
  render(
    <MemoryRouter>
      <SidebarProvider>
        <PickListPage />
        <Toaster />
      </SidebarProvider>
    </MemoryRouter>
  );
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Alliances' }), { button: 0 });
  await screen.findByText('Alliance options');
};
const card = (team: number) =>
  screen.getByRole('button', { name: new RegExp(`^Add team ${team} `) });
const spot = (alliance: number, pick: string) =>
  screen.getByRole('button', { name: new RegExp(`^Alliance ${alliance}, ${pick}: `) });
const press = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));
const order = () =>
  within(screen.getByRole('region', { name: 'Available Teams' }))
    .getAllByRole('button', { name: /^Team \d+/ })
    .map(button => Number(/\d+/.exec(button.getAttribute('aria-label')!)![0]));

beforeEach(async () => {
  localStorage.setItem('eventKey', EVENT);
  localStorage.setItem('myTeamNumber', '1002');
  const everyone = [...LEFT, ...(TAKEN.flat().filter(Boolean) as number[])];
  saveSchedule(
    Array.from({ length: 5 }, (_, match) => ({
      matchNum: match + 1,
      redAlliance: everyone.slice(match * 6, match * 6 + 3).map(String),
      blueAlliance: everyone.slice(match * 6 + 3, match * 6 + 6).map(String),
    })),
    EVENT
  );
});

describe('following alliance selection', () => {
  it('adds a team with one tap, says whose turn it is, and undoes it', async () => {
    setUp();
    await open();
    expect(screen.getByText('Alliance 2 is choosing')).toBeTruthy();
    expect(screen.getByText('1 pick before yours')).toBeTruthy();
    expect(order()).toEqual([3006, 4002, 4000, 3004, 4001, 4003, 4004, 3007]);

    fireEvent.click(card(4001));
    expect(screen.getByText('Your turn')).toBeTruthy();
    expect(spot(2, 'Pick 2').textContent).toBe('4001');
    expect(saved().selection.alliances[1]).toEqual([1001, 2001, 4001, null]);

    press(/^Undo/);
    expect(screen.getByText('Alliance 2 is choosing')).toBeTruthy();
    expect(saved().selection.alliances).toEqual(TAKEN);
    expect(order()).toContain(4001);
  });

  it('marks the last pick as declined and gives the turn back', async () => {
    setUp();
    await open();
    fireEvent.click(card(4001));
    press(/^Declined/);
    expect(screen.getByText('Alliance 2 is choosing')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Team 4001, declined' })).toBeTruthy();
    expect(saved().selection.declined).toEqual([3007, 4001]);
  });

  it('names a main list team that is still available on your turn', async () => {
    const alliances = TAKEN.map((teams, index): AllianceTeams => {
      if (index === 1) return [1001, 2001, 4001, null];
      return index === 3 ? [2006, 3004, 3003, null] : teams;
    });
    setUp({ alliances, turn: { round: 2, alliance: 1 } });
    await open();
    expect(screen.getByText('3010 is still available')).toBeTruthy();
    press('Pick 3010');
    expect(saved().selection.alliances[0]).toEqual([1002, 1000, 3010, null]);
    expect(screen.getByText('All picks made')).toBeTruthy();
    press('Third round');
    expect(screen.getByText('Your turn')).toBeTruthy();
    expect(spot(1, 'Pick 3')).toBeTruthy();
  });

  it('starts by asking for the first captain, and then its pick', async () => {
    await open();
    expect(screen.getByText('Who is captain of Alliance 1?')).toBeTruthy();
    fireEvent.click(card(1001));
    expect(screen.getByText('Alliance 1 is choosing')).toBeTruthy();
    fireEvent.click(card(1000));
    expect(screen.getByText('Who is captain of Alliance 2?')).toBeTruthy();
    expect(saved().selection.alliances[0]).toEqual([1001, 1000, null, null]);
  });

  it('skips to an alliance when its open spot is tapped', async () => {
    setUp({ alliances: CAPTAINS, turn: { round: 1, alliance: 2 }, declined: [] });
    await open();
    fireEvent.click(spot(3, 'Pick 1'));
    expect(screen.getByText('Alliance 3 is choosing')).toBeTruthy();
    fireEvent.click(card(2001));
    fireEvent.click(card(3010));
    expect(saved().selection.alliances.slice(1, 4)).toEqual([
      [1001, null, null, null],
      [2000, 2001, null, null],
      [2006, 3010, null, null],
    ]);
  });

  it('shows a team when its card is tapped, without picking it', async () => {
    setUp();
    await open();
    press('Team 4001');
    const sheet = await screen.findByRole('dialog', { name: 'Team 4001' });
    expect(saved().selection.alliances).toEqual(TAKEN);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add to Alliance 2' }));
    expect(spot(2, 'Pick 2').textContent).toBe('4001');
    // Declined, so there is nothing to add it with.
    expect(screen.queryByRole('button', { name: /^Add team 3007 / })).toBeNull();
  });

  it('ignores the second half of a double tap', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    setUp();
    await open();
    fireEvent.click(card(4001), { detail: 1 });
    fireEvent.click(card(4002), { detail: 2 });
    expect(saved().selection.alliances[0]).toEqual(TAKEN[0]);
  });
});

describe('less usual changes', () => {
  it('corrects an earlier pick without changing the turn', async () => {
    setUp();
    await open();
    fireEvent.click(spot(4, 'Pick 2'));
    const sheet = await screen.findByRole('dialog', { name: 'Team 3003' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Change this pick' }));
    expect(screen.getByText('For Alliance 4, Pick 2')).toBeTruthy();
    fireEvent.click(card(3004));
    expect(saved().selection.alliances[3]).toEqual([2006, 3010, 3004, null]);
    expect(screen.getByText('Alliance 2 is choosing')).toBeTruthy();
    expect(order()).toContain(3003);
  });

  it('corrects a pick to a team that is already in the table', async () => {
    setUp({ alliances: CAPTAINS, turn: { round: 1, alliance: 2 }, declined: [] });
    await open();
    fireEvent.click(spot(1, 'Pick 1'));
    fireEvent.click(await screen.findByRole('button', { name: 'Change this pick' }));
    fireEvent.click(spot(3, 'Captain'));
    expect(saved().selection.alliances[0]).toEqual([1002, 2000, null, null]);
    expect(saved().selection.alliances.map(([captain]) => captain)).toEqual([
      1002,
      1001,
      2006,
      2003,
      3008,
      3009,
      3002,
      null,
    ]);
    expect(await screen.findByText(/Captains below moved up/)).toBeTruthy();
  });

  it('picks a captain from the table and says what will happen', async () => {
    setUp({ alliances: CAPTAINS, turn: { round: 1, alliance: 2 }, declined: [] });
    await open();
    fireEvent.click(spot(6, 'Captain'));
    expect(await screen.findByText('Captains below move up one alliance.')).toBeTruthy();
    press('Alliance 2 picks captain 3008');
    expect(saved().selection.alliances[1]).toEqual([1001, 3008, null, null]);
  });

  it('opens a declined team instead of picking it', async () => {
    setUp();
    await open();
    press('Team 3007, declined');
    fireEvent.click(await screen.findByRole('button', { name: 'Not declined' }));
    expect(saved().selection.declined).toEqual([]);
    expect(card(3007)).toBeTruthy();
  });

  it('reorders the teams when the need changes, and remembers it', async () => {
    setUp();
    await open();
    press(/^Need: Defense/);
    fireEvent.click(await screen.findByRole('button', { name: /^Reliable/ }));
    expect(screen.getByRole('button', { name: /^Need: Reliable/ })).toBeTruthy();
    expect(localStorage.getItem('pickListNeed')).toBe('reliable');
  });

  it('lists every available team when the highlighted spot is tapped', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    await open();
    fireEvent.click(spot(1, 'Captain'), { detail: 1 });
    const sheet = await screen.findByRole('dialog', { name: 'Look up a team' });
    const listed = () =>
      within(within(sheet).getByRole('list', { name: 'Available teams' }))
        .getAllByRole('button', { name: /^\d+/ })
        .map(button => Number.parseInt(button.textContent!));
    expect(listed()).toHaveLength(30);
    expect(listed()).toEqual([...listed()].sort((a, b) => a - b));

    // The other half of a double tap lands on whatever has just opened.
    const add = within(sheet).getAllByRole('button', { name: 'Captain of 1' })[1]!;
    fireEvent.click(add, { detail: 2 });
    expect(saved().selection.alliances[0]![0]).toBeNull();
    fireEvent.click(add);
    expect(saved().selection.alliances[0]![0]).toBe(1001);
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(spot(1, 'Pick 1'));
    expect(await screen.findAllByRole('button', { name: 'Add to 1' })).toHaveLength(29);
  });

  it('closes a sheet without changing anything', async () => {
    setUp();
    await open();
    press('Look up');
    const sheet = await screen.findByRole('dialog', { name: 'Look up a team' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(saved().selection.alliances).toEqual(TAKEN);
    press('Alliance options');
    expect(await screen.findByRole('dialog', { name: 'Alliance options' })).toBeTruthy();
  });

  it('leaves out picked and declined teams when looking up a pick', async () => {
    setUp();
    await open();
    fireEvent.click(spot(2, 'Pick 2'));
    const list = await screen.findByRole('list', { name: 'Available teams' });
    expect(
      within(list)
        .getAllByRole('button', { name: /^\d+/ })
        .map(button => Number.parseInt(button.textContent!))
    ).toEqual([3004, 3006, 4000, 4001, 4002, 4003, 4004]);
  });

  it('finds a team by number, even one this device has never seen', async () => {
    setUp();
    await open();
    press('Look up');
    const input = await screen.findByLabelText('Team number');
    fireEvent.change(input, { target: { value: '400' } });
    expect(screen.getAllByRole('button', { name: 'Add to 2' })).toHaveLength(5);
    fireEvent.change(input, { target: { value: '99999' } });
    press('Add to 2');
    expect(saved().selection.alliances[1]).toEqual([1001, 2001, 99999, null]);
  });

  it('asks for your team once, and keeps backups and fewer alliances', async () => {
    localStorage.removeItem('myTeamNumber');
    setUp();
    render(
      <MemoryRouter>
        <SidebarProvider>
          <PickListPage />
        </SidebarProvider>
      </MemoryRouter>
    );
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Alliances' }), { button: 0 });
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(screen.getByText('Round 2')).toBeTruthy();
    expect(localStorage.getItem('myTeamNumber')).toBe('');

    press('Alliance options');
    fireEvent.click(await screen.findByRole('button', { name: 'Fewer alliances' }));
    expect(saved().selection.alliances).toHaveLength(7);
    press('Backup Teams');
    expect(await screen.findByRole('dialog', { name: 'Backup Teams' })).toBeTruthy();
    press('Back');
    expect(await screen.findByRole('dialog', { name: 'Alliance options' })).toBeTruthy();
  });

  it('chooses backup teams the way Look up finds teams', async () => {
    setUp();
    await open();
    press('Alliance options');
    fireEvent.click(await screen.findByRole('button', { name: 'Backup Teams' }));
    const sheet = await screen.findByRole('dialog', { name: 'Backup Teams' });
    const listed = (name: string) =>
      within(within(sheet).getByRole('list', { name }))
        .getAllByRole('button', { name: /^\d+/ })
        .map(button => Number.parseInt(button.textContent!));
    expect(listed('Available teams')).toEqual([3004, 3006, 4000, 4001, 4002, 4003, 4004]);

    fireEvent.click(within(sheet).getAllByRole('button', { name: 'Add' })[3]!);
    fireEvent.change(within(sheet).getByLabelText('Team number'), { target: { value: '3004' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add' }));
    expect(saved().backups).toEqual([4001, 3004]);
    expect(listed('Backup Teams')).toEqual([4001, 3004]);
    expect(listed('Available teams')).toEqual([3006, 4000, 4002, 4003, 4004]);

    fireEvent.click(within(sheet).getByRole('button', { name: /^4001/ }));
    expect(await screen.findByRole('dialog', { name: 'Team 4001' })).toBeTruthy();
    press('Back');
    await screen.findByRole('dialog', { name: 'Backup Teams' });
    press('Remove backup team 4001');
    expect(saved().backups).toEqual([3004]);
    expect(saved().selection.alliances).toEqual(TAKEN);
  });

  it('says so when a pick could not be saved', async () => {
    setUp();
    await open();
    expect(screen.getByText('Saved')).toBeTruthy();
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    fireEvent.click(card(4001));
    expect(screen.getByText('Not saved')).toBeTruthy();
    expect(spot(2, 'Pick 2').textContent).toBe('4001');
    setItem.mockRestore();
  });
});

describe('looking up teams', () => {
  const entry = (
    teamNumber: number,
    match: number,
    comments: string,
    brokenDownCount = 0,
    defense: DefensePlay[] = []
  ) => ({
    id: `${EVENT}::qm${match}::${teamNumber}::red`,
    scoutName: 'Casey',
    teamNumber,
    matchNumber: match,
    matchKey: `qm${match}`,
    eventKey: EVENT,
    allianceColor: 'red' as const,
    timestamp: match,
    comments,
    gameData: { auto: {}, teleop: { brokenDownCount, defense }, endgame: {} },
  });
  const scout = () =>
    saveScoutingEntries([
      ...[1, 2, 3, 4].map(match => entry(3006, match, `comment ${match}`, 1)),
      entry(4002, 2, 'slowed 3011'),
    ]);
  const sheet = (name: string) => screen.findByRole('dialog', { name });
  const choose = (team: number) =>
    fireEvent.click(
      within(screen.getByRole('list', { name: 'Available teams' })).getByRole('button', {
        name: new RegExp(`^${team}`),
      })
    );
  const cells = (label: string) =>
    within(screen.getByRole('rowheader', { name: label }).parentElement!)
      .getAllByRole('cell')
      .map(({ textContent }) => textContent);

  it('compares two teams from the list, and goes back step by step', async () => {
    await scout();
    setUp();
    await open();
    press('Look up');
    await sheet('Look up a team');
    choose(3006);
    await sheet('Team 3006');
    press('Compare');
    await sheet('Compare with 3006');
    // A tap here should only choose who to compare.
    expect(screen.queryByRole('button', { name: 'Add to 2' })).toBeNull();
    choose(4002);
    await sheet('Compare teams');
    await screen.findByText('Qual 2: slowed 3011');
    expect(cells('Breakdowns')).toEqual(['4', '0']);

    press('Back');
    await sheet('Compare with 3006');
    press('Back');
    await sheet('Team 3006');
    press('Back');
    await sheet('Look up a team');
    expect(saved().selection.alliances).toEqual(TAKEN);
  });

  it('compares typed numbers, and adds one of them', async () => {
    setUp();
    await open();
    press('Look up');
    const input = await screen.findByLabelText('Team number');
    fireEvent.change(input, { target: { value: '3006, 4002 4000' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await sheet('Compare teams');
    press('Add to 2: 4002');
    expect(saved().selection.alliances[1]).toEqual([1001, 2001, 4002, null]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the latest comments first, and the rest on request', async () => {
    await scout();
    setUp();
    await open();
    press('Team 3006');
    await sheet('Team 3006');
    await screen.findByText('Qual 4: comment 4');
    expect(screen.queryByText('Qual 1: comment 1')).toBeNull();
    press('Show all comments');
    expect(screen.getByText('Qual 1: comment 1')).toBeTruthy();
  });

  it('answers who has defended a team, and leaves the picks alone', async () => {
    await saveScoutingEntries([
      entry(4002, 1, '', 0, [{ team: 3011, result: 'somewhat' }]),
      entry(3006, 1, '', 0, [{ team: 3011, result: 'very' }]),
      entry(3006, 2, '', 0, [{ team: 3011, result: 'very' }]),
      entry(3001, 1, '', 0, [{ team: 3011, result: 'very' }]),
    ]);
    setUp();
    await open();
    fireEvent.click(spot(8, 'Pick 1'));
    await sheet('Team 3011');
    fireEvent.click(await screen.findByRole('button', { name: 'Who has defended 3011?' }));
    await sheet('Who has defended 3011?');
    const found = (name: string) =>
      within(screen.getByRole('region', { name }))
        .getAllByRole('button', { name: /^\d+/ })
        .map(({ textContent }) => textContent);
    expect(found('Still available')).toEqual([
      expect.stringMatching(/^30062 times, very effective/),
      expect.stringMatching(/^4002once, somewhat effective/),
    ]);
    expect(found('Not available')).toEqual([
      expect.stringMatching(/^3001once, very effectiveAlliance 7, Pick 2/),
    ]);
    press('Back');
    await sheet('Team 3011');
    press('Close');
    expect(saved().selection.alliances).toEqual(TAKEN);
  });

  it('does not offer defense if nobody recorded any', async () => {
    setUp();
    await open();
    fireEvent.click(spot(8, 'Pick 1'));
    await sheet('Team 3011');
    expect(screen.queryByRole('button', { name: /defended/ })).toBeNull();
    expect(screen.queryByText('Has defended')).toBeNull();
  });
});

it('builds lists that the alliances follow', async () => {
  await saveScoutingEntries([
    {
      id: `${EVENT}::qm1::4003::red`,
      scoutName: 'Casey',
      teamNumber: 4003,
      matchNumber: 1,
      matchKey: 'qm1',
      eventKey: EVENT,
      allianceColor: 'red',
      timestamp: 1,
      gameData: { auto: {}, teleop: {}, endgame: {} },
    },
  ]);
  setUp();
  await open();
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Pick Lists' }), { button: 0 });
  fireEvent.change(screen.getByPlaceholderText('List name...'), { target: { value: 'Climbers' } });
  press('Create List');
  expect(saved().lists.map(({ name }) => name)).toEqual([
    'Primary Pick List',
    'Defense',
    'Climbers',
  ]);
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Available Teams' }), { button: 0 });
  expect(await screen.findByText('Team 4003')).toBeTruthy();
});
