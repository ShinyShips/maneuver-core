import { pitDB, savePitScoutingEntry, saveReportedAuto } from '@/core/db/database';
import { listReportedAutos, readReportedAutos } from '@/core/field-map/reportedAutos';
import { loadPitVisit } from '@/core/lib/pitScoutingUtils';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { usePitScoutingForm } from './usePitScoutingForm';

beforeEach(async () => {
  await pitDB.pitScoutingData.clear();
  localStorage.setItem('eventKey', '2027casj');
  localStorage.setItem('currentScout', 'Casey');
});

it('starts from the last visit when this event only has autos, and keeps those autos', async () => {
  await savePitScoutingEntry({
    id: 'early',
    teamNumber: 254,
    eventKey: '2027early',
    scoutName: 'Sam',
    timestamp: 1_000,
    weight: 110,
    gameData: {},
  });
  await saveReportedAuto(
    { teamNumber: 254, eventKey: '2027casj', scoutName: 'Match Strategy' },
    { id: 'a', name: 'Center two', actions: [], updatedAt: 5 }
  );
  expect(await loadPitVisit(254, '2027casj')).toBeNull();

  const { result } = renderHook(usePitScoutingForm);
  act(() => result.current.setTeamNumber(254));
  await act(() => result.current.loadExistingEntry());
  expect(result.current.formState).toMatchObject({ weight: 110, scoutName: 'Casey' });
  await act(async () => void (await result.current.handleSubmit()));

  const report = await loadPitVisit(254, '2027casj');
  expect(report).toMatchObject({ weight: 110, scoutName: 'Casey' });
  expect(listReportedAutos(readReportedAutos(report?.gameData))).toMatchObject([
    { name: 'Center two' },
  ]);
});
