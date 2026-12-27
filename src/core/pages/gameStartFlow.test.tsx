import { SidebarProvider } from '@/core/components/ui/sidebar';
import { db, saveScoutingEntries } from '@/core/db/database';
import { processPredictionRewardsForMatches } from '@/core/lib/predictionRewards';
import { saveSchedule } from '@/core/lib/matchScheduleStorage';
import type { RescoutState } from '@/core/lib/scoutingFlow';
import { reconcileScoutProfile } from '@/core/sync/scoutProfileDocuments';
import { workflowConfig } from '@/game-template/game-schema';
import {
  createMatchPrediction,
  gamificationDB,
  getPredictionForMatch,
  getScout,
  withdrawMatchPrediction,
} from '@/game-template/gamification';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EndgamePage from './EndgamePage';
import GameStartPage from './GameStartPage';

vi.setConfig({ testTimeout: 20_000 });
vi.mock('@/core/contexts/ScoutContext', () => ({ useScout: () => ({ currentScout: 'Casey' }) }));
vi.mock('@/core/contexts/GameContext', async () => {
  const { gameDataTransformation } = await import('@/game-template/transformation');
  const { StatusToggles } = await import('@/game-template/components');
  return { useGame: () => ({ ui: { StatusToggles }, transformation: gameDataTransformation }) };
});

const EVENT = '2027txda';
const PATIENT = { timeout: 8000 };
const pages = { ...workflowConfig.pages };
const number = () => screen.getByLabelText<HTMLInputElement>('Match Number');
const team = (name: string) => screen.findByRole('button', { name }, PATIENT);
const ready = (text: RegExp) => screen.findByText(text, {}, PATIENT);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const saved = async () =>
  (await db.scoutingData.toArray()).map(({ matchKey, teamNumber }) => `${matchKey} ${teamNumber}`);

function Where() {
  return <output aria-label="page">{useLocation().pathname}</output>;
}
const page = () => screen.getByLabelText('page').textContent;

function open(state?: object) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/game-start', state }]}>
      <SidebarProvider>
        <Where />
        <Routes>
          <Route path="/game-start" element={<GameStartPage />} />
          <Route path="/endgame" element={<EndgamePage />} />
          <Route path="*" element={null} />
        </Routes>
      </SidebarProvider>
    </MemoryRouter>
  );
}

/** Starts the match and submits it from the last page. */
async function scout() {
  const start = screen.getByRole('button', { name: 'Start Scouting' });
  await waitFor(() => expect(start).toBeEnabled(), PATIENT);
  fireEvent.click(start);
  fireEvent.click(await screen.findByRole('button', { name: /Submit/ }, PATIENT));
}

beforeEach(async () => {
  // The shortest way through, because only the ends matter here.
  Object.assign(workflowConfig.pages, {
    autoStart: false,
    autoScoring: false,
    teleopScoring: false,
  });
  await gamificationDB.predictions.clear();
  localStorage.setItem('eventKey', EVENT);
  localStorage.setItem('playerStation', 'red-2');
  saveSchedule(
    [
      { matchNum: 1, redAlliance: ['11', '12', '13'], blueAlliance: ['14', '15', '16'] },
      { matchNum: 3, redAlliance: ['31', '32', '33'], blueAlliance: ['34', '35', '36'] },
    ],
    EVENT
  );
});
afterEach(() => void Object.assign(workflowConfig.pages, pages));

describe('teams', () => {
  it('belong to the match on screen the moment it changes', async () => {
    open();
    await ready(/Qual 1 .* Team 12 /);
    fireEvent.change(number(), { target: { value: '3' } });
    // No waiting: pressing Start right away must not save match 3 with match 1's team.
    expect(screen.getByText(/Qual 3 .* Team 32 /)).toBeTruthy();
  });

  it('are typed for a match that is not in the schedule', async () => {
    open();
    await ready(/Team 12 /);
    fireEvent.change(number(), { target: { value: '99' } });
    expect(screen.getByText(/Qual 99 isn't in the schedule/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start Scouting' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Team'), { target: { value: '254' } });
    await scout();
    await waitFor(async () => expect(await saved()).toEqual(['qm99 254']), PATIENT);
  });

  it('of the last event are not offered at the next one', async () => {
    localStorage.setItem('eventKey', '2027txho');
    open();
    expect(await ready(/schedule for 2027txho isn't on this device yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^12/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Start Scouting' })).toBeDisabled();
  });

  it('that are made up are never saved, and do not move the match number', async () => {
    localStorage.setItem('eventKey', '2027txho');
    localStorage.setItem('currentMatchNumber', '5');
    open();
    fireEvent.click(await team('Practice with made-up teams'));
    await team('0002 Your position');
    expect(screen.getByRole('button', { name: 'Red Wins' })).toBeDisabled();
    await scout();
    await waitFor(() => expect(page()).toBe('/game-start'), PATIENT);
    expect(await team('0002 Your position')).toBeTruthy();
    expect(await saved()).toEqual([]);
    expect(localStorage.getItem('currentMatchNumber')).toBe('5');
    click('Stop');
    expect(screen.queryByRole('button', { name: /^0002/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Start Scouting' })).toBeDisabled();
  });
});

describe('match type', () => {
  it('stays on playoffs after a match, and goes on to the next one', async () => {
    localStorage.setItem('currentMatchType', 'sf');
    localStorage.setItem('currentMatchNumber', '3');
    open();
    // Not the teams of Qual 3.
    expect(await ready(/only has qualification matches/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Team'), { target: { value: '254' } });
    await scout();
    await waitFor(async () => expect(await saved()).toEqual(['sf3m1 254']), PATIENT);
    await waitFor(() => expect(number().value).toBe('4'), PATIENT);
    expect(localStorage.getItem('currentMatchType')).toBe('sf');
  });
});

describe('scouting an old match again', () => {
  const rescout: RescoutState = {
    isRescout: true,
    matchNumber: '3',
    matchType: 'sf',
    alliance: 'blue',
    eventKey: '2027early',
    teams: ['71', '72'],
    currentTeamIndex: 0,
  };

  it('goes through the alliance and leaves the scout where they were', async () => {
    localStorage.setItem('currentMatchNumber', '40');
    open({ rescout });
    await ready(/Semi 3 .* Team 71 /);
    await scout();
    await ready(/Semi 3 .* Team 72 /);
    await scout();
    await waitFor(() => expect(page()).toBe('/match-validation'), PATIENT);
    expect((await saved()).sort()).toEqual(['sf3m1 71', 'sf3m1 72']);
    expect(localStorage.getItem('currentMatchNumber')).toBe('40');
    expect(localStorage.getItem('currentMatchType')).toBeNull();
    expect(localStorage.getItem('eventKey')).toBe(EVENT);
  });
});

describe('predictions', () => {
  const alliances = { red: { score: 3 }, blue: { score: 2 } };
  const result = (key: string, match_number: number) =>
    ({
      key: `${EVENT}_${key}`,
      event_key: EVENT,
      match_number,
      winning_alliance: 'red',
      alliances,
    }) as never;

  it('for Qual 3 and Semi 3 are kept and scored apart', async () => {
    await createMatchPrediction('Casey', EVENT, 3, 'blue');
    await createMatchPrediction('Casey', EVENT, 'sf3m1', 'red');
    expect((await getPredictionForMatch('Casey', EVENT, 'qm3'))?.predictedWinner).toBe('blue');
    expect((await getPredictionForMatch('Casey', EVENT, 'sf3m1'))?.predictedWinner).toBe('red');
    // The Blue Alliance calls Semi 3 match 1 of set 3.
    const { results } = await processPredictionRewardsForMatches([
      result('qm1', 1),
      result('sf3m1', 1),
      result('qm3', 3),
    ]);
    expect(results.map(({ label, correctPredictions }) => [label, correctPredictions])).toEqual([
      ['Semi 3', 1],
      ['Qual 3', 0],
    ]);
  });

  it('from an earlier version still belong to their qualification match', async () => {
    await gamificationDB.predictions.put({
      id: 'old',
      scoutName: 'Casey',
      eventKey: EVENT,
      matchNumber: 3,
      predictedWinner: 'red',
      timestamp: 1,
      verified: false,
    });
    expect(await getPredictionForMatch('Casey', EVENT, 3)).toMatchObject({ id: 'old' });
    expect(await getPredictionForMatch('Casey', EVENT, 'sf3m1')).toBeUndefined();
  });

  it('are taken back with No Prediction, and do not return from another device', async () => {
    open();
    await ready(/Team 12 /);
    click('Red Wins');
    await waitFor(
      async () => expect(await getPredictionForMatch('Casey', EVENT, 1)).toBeTruthy(),
      PATIENT
    );
    const other = await gamificationDB.predictions.toArray();
    await new Promise(resolve => setTimeout(resolve, 5));
    click('No Prediction');
    await waitFor(
      async () => expect(await getPredictionForMatch('Casey', EVENT, 1)).toBeUndefined(),
      PATIENT
    );
    // The other device still has the choice from before.
    const scoutProfile = (await getScout('Casey'))!;
    const merged = reconcileScoutProfile(
      {
        scout: scoutProfile,
        predictions: await gamificationDB.predictions.toArray(),
        achievements: [],
      },
      { scout: scoutProfile, predictions: other, achievements: [] }
    );
    expect(merged).toMatchObject({ payload: { predictions: [{ withdrawn: true }] } });
    const { summary } = await processPredictionRewardsForMatches([result('qm1', 1)]);
    expect(summary.processedPredictionCount).toBe(0);
    // Choosing again counts again.
    click('Blue Wins');
    await waitFor(
      async () =>
        expect(await getPredictionForMatch('Casey', EVENT, 1)).toMatchObject({
          predictedWinner: 'blue',
        }),
      PATIENT
    );
  });

  it('are not made newer by starting the match', async () => {
    const first = await createMatchPrediction('Casey', EVENT, 1, 'red');
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(await createMatchPrediction('Casey', EVENT, 1, 'red')).toEqual(first);
    await withdrawMatchPrediction('Casey', EVENT, 9);
    expect(await gamificationDB.predictions.count()).toBe(1);
  });
});

it('says which teams were already scouted in this match only', async () => {
  const entry = (matchKey: string, teamNumber: number) => ({
    id: `${EVENT}::${matchKey}::${teamNumber}::red`,
    scoutName: 'Sam',
    teamNumber,
    matchNumber: 3,
    matchKey,
    eventKey: EVENT,
    allianceColor: 'red' as const,
    timestamp: 1,
    gameData: {},
  });
  await saveScoutingEntries([entry('qm3', 31), entry('sf3m1', 33)]);
  localStorage.setItem('currentMatchNumber', '3');
  open();
  expect(await team('31 Scouted')).toBeTruthy();
  expect(screen.getByRole('button', { name: '33' })).toBeTruthy();
});
