import { db } from '@/core/db/database';
import type { PathWaypoint } from '@/core/field-map';
import { scoringInput, workflowConfig } from '@/game-template/game-schema';
import { csvExcludedFields } from '@/game-template/transformation';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AutoScoringPage from './AutoScoringPage';
import EndgamePage from './EndgamePage';
import TeleopScoringPage from './TeleopScoringPage';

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
const click = async (name: string | RegExp) =>
  fireEvent.click((await screen.findAllByRole('button', { name }))[0]!);

function tapField(x: number, y: number) {
  const surface = screen.getByTestId('field-surface');
  for (const type of ['pointerdown', 'pointerup']) {
    fireEvent(
      surface,
      Object.assign(new MouseEvent(type, { bubbles: true, clientX: x * 1000, clientY: y * 500 }), {
        pointerId: 1,
      })
    );
  }
}

beforeEach(() => {
  scoringInput.auto = 'map';
  scoringInput.teleop = 'map';
  workflowConfig.pages.autoStart = false;
  const box = { left: 0, top: 0, width: 1000, height: 500 } as DOMRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(box);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  scoringInput.auto = 'buttons';
  scoringInput.teleop = 'buttons';
  workflowConfig.pages.autoStart = true;
});

it('saves the paths, start position and counts of a match scouted on the map', async () => {
  render(
    <MemoryRouter initialEntries={[{ pathname: '/auto-scoring', state: { inputs } }]}>
      <Routes>
        <Route path="/auto-scoring" element={<AutoScoringPage />} />
        <Route path="/teleop-scoring" element={<TeleopScoringPage />} />
        <Route path="/endgame" element={<EndgamePage />} />
      </Routes>
    </MemoryRouter>
  );
  await click(/Position 2/);
  await click('Confirm start');
  await click(/^Score/);
  tapField(0.7, 0.5);
  await click(/^Collect/);
  await click(/^Score/);
  tapField(0.8, 0.4);
  await click('Undo');
  await click(/^Score/);
  tapField(0.75, 0.6);
  await click(/Continue to Teleop/);
  await screen.findByRole('heading', { name: 'Teleoperated' });
  await click(/^Score/);
  tapField(0.7, 0.5);
  await click(/Continue to Endgame/);
  await click(/Submit/);

  await waitFor(async () => expect(await db.scoutingData.count()).toBe(1));
  const { gameData } = (await db.scoutingData.toArray())[0]!;
  const { auto, teleop } = gameData as Record<'auto' | 'teleop', Record<string, unknown>>;
  expect(auto).toMatchObject({ startPosition: 2, action1Count: 2 });
  expect(teleop).toMatchObject({ action1Count: 1 });
  const path = auto.autoPath as PathWaypoint[];
  expect(path.map(({ type }) => type)).toEqual(['start', 'score', 'collect', 'score']);
  // Red scored on the right of the screen, which is Blue's left when saved.
  expect(path[1]!.position).toEqual({ x: 0.3, y: 0.5 });
  expect(path[3]!.position).toEqual({ x: 0.25, y: 0.4 });
  expect(teleop.teleopPath).toHaveLength(1);
  // Sync, QR and JSON transfers all send matches as JSON.
  expect(JSON.parse(JSON.stringify(gameData))).toEqual(gameData);
  expect(csvExcludedFields).toEqual(['auto.autoPath', 'teleop.teleopPath']);
}, 20_000);
