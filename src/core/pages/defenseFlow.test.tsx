import { db } from '@/core/db/database';
import { saveSchedule } from '@/core/lib/matchScheduleStorage';
import { getStrategySnapshots } from '@/core/lib/strategySnapshotCache';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import EndgamePage from './EndgamePage';
import TeleopScoringPage from './TeleopScoringPage';

vi.mock('@/core/contexts/ScoutContext', () => ({ useScout: () => ({ currentScout: 'Casey' }) }));
vi.mock('@/core/contexts/GameContext', async () => {
  const { gameDataTransformation } = await import('@/game-template/transformation');
  const { StatusToggles } = await import('@/game-template/components');
  return { useGame: () => ({ ui: { StatusToggles }, transformation: gameDataTransformation }) };
});

const inputs = {
  eventKey: '2027test',
  matchNumber: '4',
  matchType: 'qm',
  selectTeam: '3006',
  alliance: 'red',
  scoutName: 'Casey',
};
const saved = () => JSON.parse(localStorage.getItem('defensePlays')!);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const open = async (more = {}) => {
  const page = render(
    <MemoryRouter
      initialEntries={[{ pathname: '/teleop-scoring', state: { inputs: { ...inputs, ...more } } }]}
    >
      <Routes>
        <Route path="/teleop-scoring" element={<TeleopScoringPage />} />
        <Route path="/endgame" element={<EndgamePage />} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByRole('heading', { name: 'Teleoperated' });
  return page;
};
const openSheet = async (name: string | RegExp = 'Defense') => {
  press(name);
  return within(await screen.findByRole('dialog', { name: 'Who are they defending?' }));
};

beforeEach(() => {
  saveSchedule(
    [{ matchNum: 4, redAlliance: ['3006', '1', '2'], blueAlliance: ['3011', '4006', '254'] }],
    '2027test'
  );
});

it('records who a robot defended, and counts it in the stats', async () => {
  await open();
  const sheet = await openSheet();
  expect(sheet.getByRole('button', { name: /^Very effective/ })).toBeDisabled();
  expect(
    within(sheet.getByRole('group', { name: 'Opponents' }))
      .getAllByRole('button')
      .map(({ textContent }) => textContent)
  ).toEqual(['13011', '24006', '3254']);
  fireEvent.click(sheet.getByRole('button', { name: '3011' }));
  const very = sheet.getByRole('button', { name: /^Very effective/ });
  fireEvent.click(very);
  // A second tap while the sheet closes.
  fireEvent.click(very);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(saved()).toEqual([{ team: 3011, result: 'very' }]);
  expect(screen.getByText('Defended 3011')).toBeTruthy();

  fireEvent.click(screen.getAllByRole('button', { name: /Continue to Endgame/ })[0]!);
  fireEvent.click((await screen.findAllByRole('button', { name: /Submit/ }))[0]!);
  await waitFor(async () => expect(await db.scoutingData.count()).toBe(1));
  expect((await db.scoutingData.toArray())[0]!.gameData).toMatchObject({
    teleop: { defense: [{ team: 3011, result: 'very' }] },
  });
  await waitFor(() => expect(localStorage.getItem('defensePlays')).toBeNull());
  const [stats] = await getStrategySnapshots('2027test');
  expect(stats!.defended).toEqual([
    { defender: 3006, target: 3011, times: 1, very: 1, somewhat: 0, not: 0 },
  ]);
}, 20_000);

it('takes back only the defense, and survives a reload', async () => {
  const page = await open();
  press(/^Action 1/);
  for (const result of [/^Somewhat effective/, /^Not effective/]) {
    const sheet = await openSheet(/^Defense/);
    fireEvent.click(sheet.getByRole('button', { name: '4006' }));
    fireEvent.click(sheet.getByRole('button', { name: result }));
  }
  page.unmount();
  await open();
  expect(screen.getByRole('button', { name: 'Defense (2)' })).toBeTruthy();
  press('Undo Last Change');
  expect(saved()).toEqual([{ team: 4006, result: 'somewhat' }]);
  press('Undo Last Change');
  expect(saved()).toEqual([]);
  expect(JSON.parse(localStorage.getItem('teleopStateStack')!)).toHaveLength(1);
});

it('works with only a keyboard, and by typing a team that is not in the schedule', async () => {
  await open({ matchNumber: '9' });
  fireEvent.keyDown(document.body, { key: 'q' });
  const typed = within(await screen.findByRole('dialog'));
  expect(typed.queryByRole('group', { name: 'Opponents' })).toBeNull();
  fireEvent.change(typed.getByLabelText('Team number'), { target: { value: '118' } });
  fireEvent.keyDown(document.body, { key: 'd' });
  expect(saved()).toEqual([{ team: 118, result: 'not' }]);
});

it('keeps its keys away from the page behind it', async () => {
  await open();
  await openSheet();
  // X is Broken Down on the page.
  fireEvent.keyDown(document.body, { key: 'x' });
  fireEvent.keyDown(document.body, { key: '2' });
  fireEvent.keyDown(document.body, { key: 'a' });
  expect(saved()).toEqual([{ team: 4006, result: 'very' }]);
  expect(screen.getByRole('button', { name: 'Broken Down' })).toBeTruthy();
});

it('is off while the robot is broken down', async () => {
  await open();
  press('Broken Down');
  expect(screen.getByRole('button', { name: 'Defense' })).toBeDisabled();
  fireEvent.keyDown(document.body, { key: 'q' });
  expect(screen.queryByRole('dialog')).toBeNull();
});
