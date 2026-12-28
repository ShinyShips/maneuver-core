import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { SidebarProvider } from '@/core/components/ui/sidebar';
import { db } from '@/core/db/database';
import { workflowConfig } from '@/game-template/game-schema';
import AutoScoringPage from './AutoScoringPage';
import EndgamePage from './EndgamePage';
import GameStartPage from './GameStartPage';
import TeleopScoringPage from './TeleopScoringPage';

vi.mock('@/core/contexts/ScoutContext', () => ({ useScout: () => ({ currentScout: 'Casey' }) }));
vi.mock('@/core/contexts/GameContext', async () => {
  const { gameDataTransformation } = await import('@/game-template/transformation');
  const { StatusToggles } = await import('@/game-template/components');
  return { useGame: () => ({ ui: { StatusToggles }, transformation: gameDataTransformation }) };
});

const inputs = {
  eventKey: '2026test',
  matchNumber: '4',
  matchType: 'qm',
  selectTeam: '3314',
  alliance: 'red',
  scoutName: 'Casey',
};

let now = 1_000_000;
const wait = (ms: number) => void (now += ms);
const click = async (name: string | RegExp) =>
  fireEvent.click((await screen.findAllByRole('button', { name }))[0]!);

function openPage(pathname: string, state: object = { inputs }) {
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  return render(
    <MemoryRouter initialEntries={[{ pathname, state }]}>
      <Routes>
        <Route path="/game-start" element={
            <SidebarProvider>
              <GameStartPage />
            </SidebarProvider>
          } />
        <Route path="/auto-start" element={<p>Start position page</p>} />
        <Route path="/auto-scoring" element={<AutoScoringPage />} />
        <Route path="/teleop-scoring" element={<TeleopScoringPage />} />
        <Route path="/endgame" element={<EndgamePage />} />
      </Routes>
    </MemoryRouter>
  );
}

it('records a robot that breaks down in auto, drives again, and stops for good', async () => {
  openPage('/auto-scoring');
  await click('Broken Down');
  expect(await screen.findByRole('button', { name: /^Action 1/ })).toBeDisabled();
  wait(5_000);
  await click(/Continue to Teleop/);
  await screen.findByRole('heading', { name: 'Teleoperated' });
  wait(10_000);
  await click('Robot is driving again');
  expect(await screen.findByRole('button', { name: /^Action 1/ })).toBeEnabled();
  wait(20_000);
  fireEvent.keyDown(document.body, { key: 'x' });
  await screen.findByRole('button', { name: 'Robot is driving again' });
  wait(30_000);
  await click(/Continue to Endgame/);
  wait(90_000);
  await click(/Submit/);

  await waitFor(async () => expect(await db.scoutingData.count()).toBe(1));
  const [saved] = await db.scoutingData.toArray();
  expect(saved!.gameData).toMatchObject({
    auto: { brokenDownCount: 1, brokenDownDuration: 5_000 },
    teleop: { brokenDownCount: 2, brokenDownDuration: 40_000 },
  });
  await waitFor(() => expect(localStorage.getItem('brokenDownPeriods')).toBeNull());
}, 20_000);

it('undoes only the breakdown, not the action before it', async () => {
  openPage('/teleop-scoring');
  await click(/^Action 1/);
  await click('Broken Down');
  await click('Undo Last Change');
  expect(await screen.findByRole('button', { name: 'Broken Down' })).toBeVisible();
  expect(JSON.parse(localStorage.getItem('teleopStateStack')!)).toHaveLength(1);
  expect(JSON.parse(localStorage.getItem('brokenDownPeriods')!)).toEqual([]);
});

it('starts a new match clean after one was left unfinished', async () => {
  const unfinished = openPage('/teleop-scoring');
  await click('Broken Down');
  await screen.findByRole('button', { name: 'Robot is driving again' });
  localStorage.setItem('autoRobotStatus', '{"autoToggle":true}');
  unfinished.unmount();

  const next = openPage('/game-start', { inputs: { ...inputs, matchNumber: '5' } });
  await click('Start Scouting');
  await screen.findByText('Start position page');
  expect(localStorage.getItem('autoRobotStatus')).toBeNull();
  next.unmount();
  openPage('/auto-scoring');
  expect(await screen.findByRole('button', { name: 'Broken Down' })).toBeVisible();
});

it('offers No Show in auto only when the start position page is off', async () => {
  const page = openPage('/auto-scoring');
  await screen.findByRole('button', { name: 'Broken Down' });
  expect(screen.queryByRole('button', { name: 'No Show' })).toBeNull();
  page.unmount();

  workflowConfig.pages.autoStart = false;
  try {
    openPage('/auto-scoring');
    await click('No Show');
    await click('Confirm No Show');
    await waitFor(async () => expect(await db.scoutingData.count()).toBe(1));
    expect((await db.scoutingData.toArray())[0]).toMatchObject({ noShow: true, teamNumber: 3314 });
  } finally {
    workflowConfig.pages.autoStart = true;
  }
});
