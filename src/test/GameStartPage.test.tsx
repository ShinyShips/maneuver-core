import Dexie from 'dexie';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import {
  gamificationDB,
  getOrCreateScout,
  getPredictionForMatch,
} from '@/game-template/gamification';
import { createScoutProfileSyncAdapter } from '@/game-template/gamification/scoutProfileSyncAdapter';
import { processPredictionRewardsForMatches } from '@/core/lib/predictionRewards';
import { configureScoutProfileSyncPort } from '@/core/sync/scoutProfileSyncPort';
import { configureSupportedRemoteSyncBackend } from '@/core/sync/supportedRemoteSyncBackend';
import { firebaseSupportedRemoteSyncBackend } from '@/core/sync/firebase/firebaseSupportedBackend';
import { createFirebaseBackendConnection } from '@/core/sync/firebase/firebaseArtifactCodec';
import { createInMemoryRemoteSyncAdapter } from '@/core/sync/testing/inMemoryRemoteSyncAdapter';
import {
  createRemoteSyncConnection,
  createJoinDatasetInput,
  saveRemoteSyncConnection,
} from '@/core/sync/remoteSyncConnection';
import { enqueueScoutProfileUpsert } from '@/core/sync/canonicalDocumentQueue';
import { syncScoutingEntries } from '@/core/sync/remoteSyncEngine';
import { SidebarProvider } from '@/core/components/ui/sidebar';
import GameStartPage from '@/core/pages/GameStartPage';

vi.mock('@/core/contexts/ScoutContext', () => ({ useScout: () => ({ currentScout: 'Casey' }) }));
vi.mock('@/core/contexts/GameContext', () => ({ useGame: () => ({ ui: {} }) }));
vi.mock('@/core/hooks/useWorkflowNavigation', () => ({
  useWorkflowNavigation: () => ({ isConfigValid: true }),
}));

const eventKey = '2026test';
const alliance = { team_keys: [], dq_team_keys: [], surrogate_team_keys: [] };
const match = {
  key: '2026test_qm24',
  event_key: eventKey,
  match_number: 24,
  comp_level: 'qm',
  set_number: 1,
  winning_alliance: 'red' as const,
  score_breakdown: null,
  alliances: { red: { ...alliance, score: 3 }, blue: { ...alliance, score: 2 } },
  time: 1,
  actual_time: 1,
  predicted_time: 1,
  post_result_time: 2,
};

async function checkProfileAndScoring() {
  configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);
  const remote = createInMemoryRemoteSyncAdapter();
  const operatorDeviceId = 'test-owner';
  const { datasetId } = await remote.createDataset({ displayName: 'Test', operatorDeviceId });
  const credential = await remote.createJoinCredential({ datasetId, operatorDeviceId });
  const invitation = {
    datasetId,
    datasetName: 'Test',
    credentialId: credential.credentialId,
    credentialSecret: credential.secret,
    supportedBackend: createFirebaseBackendConnection({ firebase: { projectId: 'demo-test' } }),
  };
  const connection = createRemoteSyncConnection(invitation, { deviceDisplayName: 'Test scout' });
  await remote.joinDataset(createJoinDatasetInput(invitation, connection));
  saveRemoteSyncConnection(connection);
  const disconnect = configureScoutProfileSyncPort(createScoutProfileSyncAdapter());
  try {
    await enqueueScoutProfileUpsert('Casey');
    expect((await syncScoutingEntries(remote)).pushedCount).toBe(1);
    expect((await syncScoutingEntries(remote)).pushedCount).toBe(0);
    const scored = await processPredictionRewardsForMatches([match]);
    expect(scored.summary.totalStakesAwarded).toBeGreaterThan(0);
    expect((await processPredictionRewardsForMatches([match])).summary.totalStakesAwarded).toBe(0);
    expect((await syncScoutingEntries(remote)).pushedCount).toBe(1);
  } finally {
    disconnect();
  }
}

it('saves Red Wins from the match input as a syncable, scoreable prediction', async () => {
  localStorage.setItem('eventKey', eventKey);
  render(
    <MemoryRouter>
      <SidebarProvider>
        <GameStartPage />
      </SidebarProvider>
    </MemoryRouter>
  );
  const input = screen.getByLabelText('Match Number');
  const red = screen.getByRole('button', { name: 'Red Wins' });
  fireEvent.change(input, { target: { value: '' } });
  expect(red).toBeDisabled();
  fireEvent.change(input, { target: { value: '24' } });
  fireEvent.click(red);
  await waitFor(async () => {
    expect(await getPredictionForMatch('Casey', eventKey, 24)).toMatchObject({
      matchNumber: 24,
      predictedWinner: 'red',
    });
  });
  await checkProfileAndScoring();
});

it('repairs version 4 text keys without awarding a previously verified match twice', async () => {
  await gamificationDB.delete();
  const old = new Dexie('ScoutGamificationDB');
  old.version(4).stores({
    scouts:
      'name, stakes, stakesFromPredictions, totalPredictions, correctPredictions, currentStreak, longestStreak, lastUpdated',
    predictions:
      'id, scoutName, eventKey, matchNumber, predictedWinner, timestamp, verified, [scoutName+eventKey+matchNumber]',
    scoutAchievements: '[scoutName+achievementId], scoutName, achievementId, unlockedAt',
  });
  const row = {
    scoutName: 'Casey',
    eventKey,
    predictedWinner: 'red',
    timestamp: 2,
    verified: false,
  };
  try {
    await old.table('predictions').bulkPut([
      { ...row, id: 'text', matchNumber: '24' },
      { ...row, id: 'older', matchNumber: 24, timestamp: 1, predictedWinner: 'blue' },
      { ...row, id: 'duplicate', matchNumber: '25', scoutName: 'Alex' },
      { ...row, id: 'scored', matchNumber: 25, scoutName: 'Alex', timestamp: 1, verified: true },
    ]);
  } finally {
    old.close();
    await gamificationDB.open();
  }
  await getOrCreateScout('Casey');
  expect(await getPredictionForMatch('Casey', eventKey, 24)).toMatchObject({ id: 'text' });
  expect(await getPredictionForMatch('Alex', eventKey, 25)).toMatchObject({
    id: 'scored',
    verified: true,
  });
  expect(await gamificationDB.predictions.count()).toBe(2);
  await checkProfileAndScoring();
});
