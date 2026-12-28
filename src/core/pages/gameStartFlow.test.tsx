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
/** The team and match in the bottom bar, which is what gets saved. */
const chosen = () => screen.getByRole('contentinfo').querySelector('[aria-live]')!.textContent;
const choose = (text: string) => waitFor(() => expect(chosen()).toBe(text), PATIENT);
const isMissing = (what: string) => screen.getByRole('button', { name: what });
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
  fireEvent.click(await screen.findByRole('button', { name: 'Start Scouting' }, PATIENT));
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
    await choose('12Qual 1 · Red 2');
    fireEvent.change(number(), { target: { value: '3' } });
    // No waiting: pressing Start right away must not save match 3 with match 1's team.
    expect(chosen()).toBe('32Qual 3 · Red 2');
    click('Previous match');
    expect(chosen()).toBe('–Qual 2');
    click('Previous match');
    expect(chosen()).toBe('12Qual 1 · Red 2');
  });

  it('of both alliances are offered, and one tap picks the alliance too', async () => {
    open();
    await choose('12Qual 1 · Red 2');
    expect(screen.getByText('Picked by your role')).toBeTruthy();
    click('Blue 3, team 16');
    expect(chosen()).toBe('16Qual 1 · Blue 3');
    expect(screen.getByText('Not your assigned team')).toBeTruthy();
    await scout();
    await waitFor(async () => expect(await saved()).toEqual(['qm1 16']), PATIENT);
    expect((await db.scoutingData.toArray())[0]).toMatchObject({ allianceColor: 'blue' });
  });

  it('that are not in the line-up can be typed, until the match changes', async () => {
    open();
    await choose('12Qual 1 · Red 2');
    click('Different team?');
    expect(isMissing('Enter a team')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Team number'), { target: { value: '9x9' } });
    click('Blue');
    expect(chosen()).toBe('99Qual 1 · Blue');
    click('Back to the line-up');
    expect(chosen()).toBe('12Qual 1 · Red 2');
    click('Different team?');
    fireEvent.change(number(), { target: { value: '3' } });
    expect(chosen()).toBe('32Qual 3 · Red 2');
  });

  it('have to be picked by a lead, who has no place of their own', async () => {
    localStorage.setItem('playerStation', 'lead');
    open();
    click('Pick a team');
    const first = screen.getByRole('button', { name: 'Blue 1, team 14' });
    expect(document.activeElement).toBe(first);
    fireEvent.click(first);
    expect(chosen()).toBe('14Qual 1 · Blue 1');
  });

  it('are typed for a match that is not in the schedule', async () => {
    open();
    await choose('12Qual 1 · Red 2');
    fireEvent.change(number(), { target: { value: '99' } });
    expect(screen.getByText(/Qual 99 isn't in the schedule \(1 to 3\)/)).toBeTruthy();
    click('Enter a team');
    expect(document.activeElement).toBe(screen.getByLabelText('Team number'));
    fireEvent.change(screen.getByLabelText('Team number'), { target: { value: '254' } });
    await scout();
    await waitFor(async () => expect(await saved()).toEqual(['qm99 254']), PATIENT);
  });

  it('of the last event are not offered at the next one', async () => {
    localStorage.setItem('eventKey', '2027txho');
    open();
    expect(await ready(/The 2027txho schedule isn't on this device yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /team 12/ })).toBeNull();
    expect(isMissing('Enter a team')).toBeTruthy();
  });

  it('that are made up are never saved, and do not move the match number', async () => {
    localStorage.setItem('eventKey', '2027txho');
    localStorage.setItem('currentMatchNumber', '5');
    open();
    fireEvent.click(await team('Practice match'));
    await team('Red 2, team 0002, You');
    expect(screen.getByRole('button', { name: 'Red Wins' })).toBeDisabled();
    await scout();
    await waitFor(() => expect(page()).toBe('/game-start'), PATIENT);
    expect(await team('Red 2, team 0002, You')).toBeTruthy();
    expect(await saved()).toEqual([]);
    expect(localStorage.getItem('currentMatchNumber')).toBe('5');
    click('Stop practicing');
    expect(screen.queryByRole('button', { name: /team 0002/ })).toBeNull();
    expect(isMissing('Enter a team')).toBeTruthy();
  });
});

describe('match type', () => {
  it('stays on playoffs after a match, and goes on to the next one', async () => {
    localStorage.setItem('currentMatchType', 'sf');
    localStorage.setItem('currentMatchNumber', '3');
    open();
    // Not the teams of Qual 3.
    expect(await ready(/Playoff line-ups aren't in the schedule/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Team number'), { target: { value: '254' } });
    await scout();
    await waitFor(async () => expect(await saved()).toEqual(['sf3m1 254']), PATIENT);
    await waitFor(() => expect(number().value).toBe('4'), PATIENT);
    expect(localStorage.getItem('currentMatchType')).toBe('sf');
  });

  it('can be looked at without losing the match number', async () => {
    localStorage.setItem('currentMatchNumber', '3');
    open();
    await choose('32Qual 3 · Red 2');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Semi' }));
    expect(chosen()).toBe('–Semi 1');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Qual' }));
    expect(chosen()).toBe('32Qual 3 · Red 2');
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
    await choose('71Semi 3 · Blue');
    expect(screen.getByText(/2027early · Blue alliance · team 1 of 2/)).toBeTruthy();
    await scout();
    await choose('72Semi 3 · Blue');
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
    await choose('12Qual 1 · Red 2');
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
  fireEvent.click(await team('Red 1, team 31, Scouted'));
  expect(screen.getByText('Already scouted by Sam. Submitting again replaces it.')).toBeTruthy();
  click('Red 3, team 33');
  expect(screen.queryByText(/Already scouted/)).toBeNull();
});
