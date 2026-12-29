import { Toaster } from '@/core/components/ui/sonner';
import { saveReportedAuto, saveScoutingEntries } from '@/core/db/database';
import { SidebarProvider } from '@/core/components/ui/sidebar';
import { createSelection, placeTeam } from '@/core/lib/allianceSelection';
import { loadPickLists, savePickLists } from '@/core/lib/pickListStorage';
import { saveSchedule } from '@/core/lib/matchScheduleStorage';
import { forgetAttempts, statSourceDB } from '@/core/lib/statSourceData';
import { useMatchStrategy } from '@/core/hooks/useMatchStrategy';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { matchStrategyConfig } from '@/game-template/match-strategy-config';
import MatchStrategyPage from './MatchStrategyPage';

vi.setConfig({ testTimeout: 20_000 });

const image = (name: string) => `data:image/png;base64,${name}`;
const savedPlan = () => JSON.parse(localStorage.getItem('matchPlan')!);
const savePlan = (plan: object) => localStorage.setItem('matchPlan', JSON.stringify(plan));
// By label, because searching by role is slow, and with time to spare for a busy computer.
const PATIENT = { timeout: 8000 };
const slot = (label: RegExp) => screen.findByLabelText(label, {}, PATIENT);
const press = (key: string, options = {}) => fireEvent.keyDown(document.body, { key, ...options });

const scouted = (teamNumber: number, matchNumber: number, extra = {}) => ({
  id: `2027test::qm${matchNumber}::${teamNumber}::red`,
  scoutName: 'Casey',
  teamNumber,
  matchNumber,
  matchKey: `qm${matchNumber}`,
  eventKey: '2027test',
  allianceColor: 'red' as const,
  timestamp: matchNumber,
  gameData: { auto: { action1Count: 2 }, teleop: { action1Count: 4 }, endgame: {} },
  ...extra,
});

function open() {
  return render(
    <MemoryRouter>
      <SidebarProvider>
        <MatchStrategyPage />
      </SidebarProvider>
    </MemoryRouter>
  );
}

/** Answers from the proxy by provider and the start of the endpoint. Anything else fails. */
function answer(answers: Record<string, unknown>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const { searchParams } = new URL(String(input), 'http://localhost');
    const request = `${searchParams.get('provider')} ${searchParams.get('endpoint')}`;
    const found = Object.keys(answers).find(start => request.startsWith(start));
    return found
      ? new Response(JSON.stringify(answers[found]))
      : new Response(JSON.stringify({ error: 'down' }), { status: 503 });
  });
}

beforeEach(async () => {
  forgetAttempts();
  await statSourceDB.rows.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  answer({});
  localStorage.setItem('eventKey', '2027test');
  saveSchedule(
    [
      { matchNum: 7, redAlliance: ['1', '2', '3'], blueAlliance: ['4', '5', '6'] },
      { matchNum: 71, redAlliance: ['11', '12', '13'], blueAlliance: ['14', '15', '16'] },
    ],
    '2027test'
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 1000,
    height: 500,
  } as DOMRect);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

describe('getting teams in', () => {
  it('fills in the teams of a match number that is typed', async () => {
    open();
    expect(screen.getByText(/Enter a match number, or tap a slot/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Match #'), { target: { value: '7' } });
    await waitFor(() => expect(savedPlan().teams).toEqual([1, 2, 3, 4, 5, 6]), PATIENT);
    expect(screen.queryByText(/Enter a match number, or tap a slot/)).toBeNull();
  });

  it('keeps teams picked by hand after a reload, even with a match number', async () => {
    savePlan({ matchNumber: '7', teams: [9999, 2, 3, 4, 5, 6] });
    open();
    await slot(/^Red 1, team 9999, /);
    await new Promise(resolve => setTimeout(resolve, 700));
    expect(savedPlan().teams[0]).toBe(9999);
  });

  it('looks the match up again when the event changes, but not when the page opens', async () => {
    await saveScoutingEntries([
      { ...scouted(21, 7), id: 'other-red', eventKey: '2027other' },
      { ...scouted(24, 7), id: 'other-blue', eventKey: '2027other', allianceColor: 'blue' },
    ]);
    savePlan({ matchNumber: '7', teams: [9999, 2, 3, 4, 5, 6] });
    const { result } = renderHook(useMatchStrategy);
    await waitFor(() => expect(result.current.availableEvents).toHaveLength(2), PATIENT);
    await new Promise(resolve => setTimeout(resolve, 700));
    expect(savedPlan().teams[0]).toBe(9999);
    act(() => result.current.changeEvent('2027other'));
    await waitFor(
      () => expect(savedPlan().teams).toEqual([21, null, null, 24, null, null]),
      PATIENT
    );
  });

  it('says when a match is not known', async () => {
    open();
    fireEvent.change(screen.getByLabelText('Match #'), { target: { value: '99' } });
    expect(await screen.findByText('No such match', {}, PATIENT)).toBeTruthy();
  });

  it('takes part of a number, then moves to the next empty slot', async () => {
    open();
    fireEvent.click(await slot(/^Pick Blue 1/));
    // 14, 15 and 16 are only in the schedule. Nobody has scouted them.
    expect(await screen.findByRole('button', { name: '14' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Team for Blue 1'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: '15' }));
    const next = await screen.findByLabelText('Team for Blue 2');
    // A number nobody has heard of works too.
    fireEvent.change(next, { target: { value: '10432' } });
    fireEvent.submit(next.closest('form')!);
    await screen.findByLabelText('Team for Blue 3');
    expect(savedPlan().teams).toEqual([null, null, null, 15, 10432, null]);
    expect(
      (screen.getByRole('button', { name: /^15\s*in Blue 1/ }) as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it('uses the player stations on a phone held sideways, where the comparison bar is collapsed', async () => {
    savePlan({ teams: [1, 2, 3, null, null, null] });
    const matchMedia = window.matchMedia;
    vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
      ...matchMedia(query),
      matches: query === '(max-height: 500px) and (min-width: 640px)',
    }));
    open();
    expect(await slot(/^Red 1, team 1$/)).toBeTruthy();
    expect(screen.queryByLabelText('Alliance comparison')).toBeNull();
    fireEvent.click(await slot(/^Pick Blue 1$/));
    fireEvent.click(await screen.findByRole('button', { name: '14' }));
    // On to the next empty slot, as in the bar.
    expect(await screen.findByLabelText('Team for Blue 2')).toBeTruthy();
    expect(savedPlan().teams).toEqual([1, 2, 3, 14, null, null]);

    const toggle = screen.getByLabelText('Comparison bar');
    fireEvent.click(toggle);
    expect(screen.getByLabelText('Alliance comparison')).toBeTruthy();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(localStorage.getItem('matchStrategyBarOpen')).toBe('true');
    fireEvent.click(toggle);
    expect(screen.queryByLabelText('Alliance comparison')).toBeNull();
  });

  it('fills an alliance from the ones on the Pick Lists page, as last corrected', async () => {
    let selection = [254, 1678, 971].reduce(
      (current, team, pick) => placeTeam(current, team, { alliance: 1, pick: pick as 0 | 1 | 2 }),
      createSelection()
    );
    // Round 1 is over, and then the pick is corrected.
    selection = placeTeam(selection, 1114, { alliance: 1, pick: 1 });
    const saved = loadPickLists('2027test');
    savePickLists('2027test', { ...saved, record: { ...saved.record, selection } });
    savePlan({ teams: [1, 2, 3, 4, 5, 6] });
    open();
    const trigger = await slot(/Choose an alliance for Blue/);
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: /Alliance 1/ }));
    expect(savedPlan().teams).toEqual([1, 2, 3, 254, 1114, 971]);
  });
});

describe('comparing the alliances', () => {
  it('adds up the teams that have stats and says when some are missing', async () => {
    await saveScoutingEntries([
      scouted(1, 1),
      scouted(1, 2),
      scouted(2, 1),
      scouted(3, 3, { noShow: true }),
    ]);
    savePlan({ teams: [1, 2, 3, null, null, null] });
    open();
    const one = await slot(/^Red 1, team 1, [\d.]+ points/);
    const points = Number(/([\d.]+) points/.exec(one.getAttribute('aria-label')!)![1]);
    expect(points).toBeGreaterThan(0);
    expect(screen.getByTestId('red-total').textContent).toBe((points * 2).toFixed(1));
    // A team that only failed to show up has no average to add.
    expect(await slot(/^Red 3, team 3, no stats/)).toBeTruthy();
    expect(screen.getByText('2 of 3 teams')).toBeTruthy();

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Teams' }), { button: 0 });
    const card = await screen.findByRole('article', { name: 'Team 3' });
    expect(within(card).getByText(/1 no-show/)).toBeTruthy();
    expect(
      within(screen.getByRole('article', { name: 'Team 1' })).getByText(/2 matches/)
    ).toBeTruthy();
  });
});

describe('stat sources', () => {
  const match13 = {
    'match13 /v1/events/2027test/teams': {
      teams: [{ teamNumber: 1, xpEnd: 50, xAuto: 10, xTele: 35, xEnd: 5, opr: 61.5 }],
    },
    'match13 /v1/years/2027/teams?page=1': {
      total: 1001,
      teams: [{ teamNumber: 1, xp: 7, xAuto: 7, xTele: 0, xEnd: 0, opr: 7 }],
    },
    'match13 /v1/years/2027/teams?page=2': {
      total: 1001,
      teams: [{ teamNumber: 2, xp: 20, xAuto: 5, xTele: 14, xEnd: 1, opr: 25 }],
    },
  };
  const choose = async (name: RegExp) => {
    fireEvent.keyDown(screen.getByRole('button', { name: /^Stats from/ }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitemradio', { name }));
  };

  it('starts with xP, and uses the season for teams that have not played at the event', async () => {
    answer(match13);
    savePlan({ teams: [1, 2, null, null, null, null] });
    open();
    expect(await slot(/^Red 1, team 1, 50.0 points/)).toBeTruthy();
    expect(await slot(/^Red 2, team 2, 20.0 points/)).toBeTruthy();
    expect(screen.getByTestId('red-total').textContent).toBe('70.0');
    expect(screen.getByRole('row', { name: /Auto 15.0/ })).toBeTruthy();

    // OPR has no phases.
    await choose(/^OPR/);
    expect(await slot(/^Red 1, team 1, 61.5 points/)).toBeTruthy();
    expect(screen.getByRole('row', { name: '– Auto –' })).toBeTruthy();
  });

  it('shows the saved numbers and the last choice without internet', async () => {
    answer({
      ...match13,
      'statbotics /team_events?event=2027test': [
        { team: 1, epa: { breakdown: { total_points: 33, auto_points: 3 } } },
      ],
    });
    savePlan({ teams: [1, null, null, null, null, null] });
    const first = open();
    await slot(/^Red 1, team 1, 50.0 points/);
    await waitFor(async () => expect(await statSourceDB.rows.count()).toBe(2));
    await choose(/^EPA/);
    await slot(/^Red 1, team 1, 33.0 points/);
    first.unmount();

    forgetAttempts();
    answer({});
    open();
    expect(await slot(/^Red 1, team 1, 33.0 points/)).toBeTruthy();
  });

  it.each([
    ['epa', '33.0'],
    ['opr', '61.5'],
  ] as const)('uses %s when it is the only source a season shows', async (only, points) => {
    answer({
      ...match13,
      'statbotics /team_events?event=2027test': [
        { team: 1, epa: { breakdown: { total_points: 33, auto_points: 3 } } },
      ],
    });
    const { sources } = matchStrategyConfig;
    matchStrategyConfig.sources = { [only]: sources[only] };
    try {
      savePlan({ teams: [1, null, null, null, null, null] });
      open();
      expect(await slot(new RegExp(`^Red 1, team 1, ${points} points`))).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^Stats from/ })).toBeNull();
    } finally {
      matchStrategyConfig.sources = sources;
    }
  });

  it('uses our own scouting when nothing else is there', async () => {
    // What a server without the proxy sends: the app's own page.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('<!doctype html>'));
    await saveScoutingEntries([scouted(1, 1)]);
    savePlan({ teams: [1, null, null, null, null, null] });
    open();
    expect(await slot(/^Red 1, team 1, [\d.]+ points/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stats from Scouted' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('button', { name: /^Stats from/ }), { key: 'Enter' });
    const xp = await screen.findByRole('menuitemradio', { name: /^xP No data yet/ });
    expect(xp.getAttribute('aria-disabled')).toBe('true');
  });
});

describe('autos', () => {
  const waypoint = (type: string, x: number, y: number, extra = {}) => ({
    id: type,
    type,
    position: { x, y },
    timestamp: 1,
    ...extra,
  });
  const autoPath = [
    waypoint('start', 0.42, 0.1, { startPosition: 0 }),
    waypoint('score', 0.256, 0.5),
  ];
  const openAutos = async (label: RegExp) => {
    fireEvent.click(await slot(label));
    fireEvent.click(await screen.findByRole('button', { name: /^Auto / }));
  };

  it('are picked by hand, and dropped when the slot gets another team', async () => {
    await saveScoutingEntries([
      scouted(1, 4, { gameData: { auto: { autoPath }, teleop: {}, endgame: {} } }),
    ]);
    savePlan({ teams: [1, 2, 3, 4, 5, 6] });
    open();
    expect((await slot(/^Play autos/)).hasAttribute('disabled')).toBe(true);
    await openAutos(/^Red 1, team 1, /);
    // Nothing is picked until someone does.
    expect(savedPlan().autos).toEqual({});
    fireEvent.click(await screen.findByRole('button', { name: /^Match 4/ }));
    expect(savedPlan().autos[0]).toMatchObject({ team: 1, source: 'scouted' });
    expect(await screen.findByLabelText('Auto picked')).toBeTruthy();
    expect(screen.getByLabelText('Play autos').hasAttribute('disabled')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Back to team' }));
    fireEvent.change(await screen.findByLabelText('Team for Red 1'), { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: /^99/ }));
    await waitFor(() => expect(savedPlan().autos).toEqual({}));
    expect(screen.queryByLabelText('Auto picked')).toBeNull();
  });

  it('that a team reported can be deleted, and brought back', async () => {
    const auto = { id: 'a', name: 'Center two', actions: autoPath as never, updatedAt: 1 };
    await saveReportedAuto({ teamNumber: 4, eventKey: '2027test', scoutName: 'Casey' }, auto);
    savePlan({
      teams: [1, 2, 3, 4, 5, 6],
      autos: { 3: { team: 4, source: 'reported', id: 'a' } },
    });
    render(<Toaster />);
    open();
    await screen.findByLabelText('Auto picked', {}, PATIENT);
    await openAutos(/^Blue 1, team 4, /);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Center two' }));
    await waitFor(() => expect(screen.queryByLabelText('Auto picked')).toBeNull(), PATIENT);
    fireEvent.click(await screen.findByText('Undo', { selector: '[data-button]' }, PATIENT));
    expect(await screen.findByLabelText('Auto picked', {}, PATIENT)).toBeTruthy();
  });
});

describe('the plan on the field', () => {
  beforeEach(() => savePlan({ teams: [1, 2, 3, 4, 5, 6] }));
  const robot = () => slot(/^Blue 1, team 4\./);

  it('drags a robot and undoes the whole drag at once', async () => {
    open();
    const target = await robot();
    const at = (type: string, x: number, y: number) =>
      fireEvent(
        target,
        Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }), {
          pointerId: 1,
        })
      );
    at('pointerdown', 30, 137);
    for (const x of [100, 200, 330]) at('pointermove', x, 237);
    at('pointerup', 330, 237);
    const moved = savedPlan().poses.autonomous[4 - 1];
    expect(moved.x).toBeCloseTo(0.33, 1);
    expect(moved.y).toBeCloseTo(0.475, 1);
    // Who stands where doesn't depend on where the robots are.
    expect(screen.getByRole('img', { name: 'Blue 1 station: team 4' })).toBeTruthy();
    press('z', { ctrlKey: true });
    await waitFor(() => expect(savedPlan().poses.autonomous).toEqual({}));
  });

  it('moves and turns a robot with the keyboard without changing the phase', async () => {
    open();
    const target = await robot();
    fireEvent.keyDown(target, { key: 'ArrowRight' });
    fireEvent.keyDown(target, { key: 'ArrowRight' });
    fireEvent.keyDown(target, { key: ']' });
    fireEvent.keyUp(target, { key: ']' });
    const { x, rotation } = savedPlan().poses.autonomous[3];
    expect(x).toBeCloseTo(0.05, 2);
    expect(rotation).toBe(105);
    expect(screen.getByRole('tab', { name: /Autonomous/ }).getAttribute('aria-selected')).toBe(
      'true'
    );
  });

  it('clears every phase, keeps the teams, and can undo', async () => {
    localStorage.setItem('fieldStrategy_teleop', image('a'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Clear All' }));
    await waitFor(() => expect(localStorage.getItem('fieldStrategy_teleop')).toBeNull());
    expect(savedPlan().teams).toEqual([1, 2, 3, 4, 5, 6]);
    press('2');
    press('z', { ctrlKey: true });
    await waitFor(() => expect(localStorage.getItem('fieldStrategy_teleop')).toBe(image('a')));
  });

  it('leaves the shortcuts alone while someone types', async () => {
    open();
    await robot();
    fireEvent.keyDown(screen.getByLabelText('Match #'), { key: 'f' });
    expect(screen.queryByRole('button', { name: 'Exit full screen' })).toBeNull();
    press('f');
    expect(screen.getByRole('button', { name: 'Exit full screen' })).toBeTruthy();
    press('ArrowRight');
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Teleop' }).getAttribute('aria-selected')).toBe('true')
    );
    press('Escape');
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Exit full screen' })).toBeNull()
    );
  });
});
