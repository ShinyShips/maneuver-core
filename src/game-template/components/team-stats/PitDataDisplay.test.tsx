import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { savePitScoutingEntry, saveReportedAuto } from '@/core/db/database';
import { PitDataDisplay } from './PitDataDisplay';

const team = { teamNumber: 3314, eventKey: '2027txda', scoutName: 'Casey' };

it('shows pit data for one event only after someone visited the pit', async () => {
  await saveReportedAuto(team, { id: 'a', name: 'Two piece', actions: [], updatedAt: 1 });
  const { unmount } = render(<PitDataDisplay teamNumber="3314" selectedEvent="2027txda" />);
  expect(await screen.findByText('No Pit Data Found')).toBeTruthy();
  unmount();

  await savePitScoutingEntry({ ...team, id: 'visit', timestamp: 2, notes: 'fast', gameData: {} });
  render(<PitDataDisplay teamNumber="3314" selectedEvent="2027txda" />);
  expect(await screen.findByText('fast')).toBeTruthy();
});
