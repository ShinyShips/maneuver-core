import { db, pitDB } from '@/core/db/database';
import { loadSchedule } from '@/core/lib/matchScheduleStorage';
import { createMatchSchedulePayload } from '@/core/lib/matchScheduleTransfer';
import { isStarted, loadPickLists } from '@/core/lib/pickListStorage';
import {
  persistedOfflineDataFixture as fixture,
  resetTestHarnessState,
} from '@/core/testing/fixtures';
import { gamificationDB } from '@/game-template/gamification';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import JSONUploader from './JSONUploader';

const matches = [{ matchNum: 1, redAlliance: ['1', '2', '3'], blueAlliance: ['4', '5', '6'] }];
const SCHEDULE_EVENT = '2027txho';

const counts = async () => ({
  matchReports: await db.scoutingData.count(),
  pitReports: await pitDB.pitScoutingData.count(),
  scouts: await gamificationDB.scouts.count(),
  predictions: await gamificationDB.predictions.count(),
  scheduled: loadSchedule(SCHEDULE_EVENT).length,
  pickLists: Number(isStarted(loadPickLists().record)),
});
const nothing = {
  matchReports: 0,
  pitReports: 0,
  scouts: 0,
  predictions: 0,
  scheduled: 0,
  pickLists: 0,
};

beforeEach(resetTestHarnessState);

// Pick lists have their own test, in pickListTransferFlow.test.tsx.
it.each([
  [
    'Scouting Data',
    /Smart Merge/,
    { entries: fixture.scoutingEntries, version: '3.0-maneuver-core' },
    { matchReports: 2 },
  ],
  [
    'Pit Scouting Data',
    /Smart Merge/,
    { entries: fixture.pitScoutingEntries, lastUpdated: 1 },
    { pitReports: 1 },
  ],
  [
    'Scout Profiles',
    /Smart Merge/,
    { scouts: fixture.scouts, predictions: fixture.predictions },
    { scouts: 1, predictions: 1 },
  ],
  [
    'Match Schedule',
    /Replace Match Schedule/,
    createMatchSchedulePayload(matches, SCHEDULE_EVENT),
    { scheduled: 1 },
  ],
])('recognizes a file of %s, and adds only that', async (name, action, data, added) => {
  const user = userEvent.setup();
  render(<JSONUploader onBack={() => undefined} />);
  const file = new File([JSON.stringify(data)], 'data.json', { type: 'application/json' });
  await user.upload(document.querySelector<HTMLInputElement>('#jsonFileInput')!, file);
  expect(
    await screen.findByRole('button', { name: `Selected: data.json (${name})` })
  ).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: action }));
  await waitFor(async () => expect(await counts()).toEqual({ ...nothing, ...added }));
});
