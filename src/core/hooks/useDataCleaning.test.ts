import { db, pitDB, saveScoutingEntries } from '@/core/db/database';
import { loadDemoData } from '@/core/lib/demoData';
import { emptyPlan, hasMatchPlan, saveMatchPlan } from '@/core/lib/matchPlan';
import { createRecord, loadPickLists, savePickLists } from '@/core/lib/pickListStorage';
import { statSourceDB } from '@/core/lib/statSourceData';
import { getStrategySnapshots } from '@/core/lib/strategySnapshotCache';
import { tbaCacheDB } from '@/core/lib/tbaCache';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { gamificationDB } from '@/game-template/gamification';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useDataCleaning } from './useDataCleaning';
import { useDataStats } from './useDataStats';

const databases = [db, pitDB, gamificationDB, tbaCacheDB, statSourceDB];

const saveLists = (eventKey: string) =>
  savePickLists({ record: { ...createRecord(), eventKey, doNotPick: [9] }, history: [] });
const listEvent = () => loadPickLists().record.eventKey;

const saveRatings = (...ids: string[]) =>
  statSourceDB.rows.bulkPut(ids.map(id => ({ id, fetchedAt: 1, teams: { 1: { xp: 5 } } })));

const saveValidation = (eventKey: string) =>
  tbaCacheDB.validationResults.put({
    id: `${eventKey}_qm1`,
    eventKey,
    matchKey: `${eventKey}_qm1`,
  } as never);

const SELECTION_KEYS = ['eventKey', 'current_event', 'matchStrategyEventFilter'];

const createEntry = (eventKey: string): ScoutingEntryBase => ({
  id: `${eventKey}-1`,
  scoutName: 'Sam',
  teamNumber: 1,
  matchNumber: 1,
  matchKey: 'qm1',
  allianceColor: 'red',
  eventKey,
  timestamp: 1,
  gameData: {},
});

const savePlan = () => saveMatchPlan({ ...emptyPlan(), matchNumber: '12' });

async function openPage() {
  const { result } = renderHook(() => {
    const { stats, refreshData } = useDataStats();
    return { stats, ...useDataCleaning(refreshData) };
  });
  await act(async () => {});
  return result;
}

beforeEach(async () => {
  localStorage.clear();
  await Promise.all(databases.flatMap(({ tables }) => tables.map(table => table.clear())));
});

describe('pick lists', () => {
  it("go with their event's data, and stay when another event's is cleared", async () => {
    saveLists('2027one');
    const page = await openPage();
    await act(() => page.current.handleClearEventData('2027two'));
    expect(listEvent()).toBe('2027one');
    await act(() => page.current.handleClearEventData('2027ONE'));
    expect(listEvent()).toBe('');
  });

  it('can be cleared alone, without the settings', async () => {
    saveLists('2027one');
    localStorage.setItem('pickListSort', 'opr');
    const page = await openPage();
    await waitFor(() => expect(page.current.stats.hasPickLists).toBe(true));
    await act(() => page.current.handleClearPickLists());
    expect(listEvent()).toBe('');
    expect(localStorage.getItem('pickListSort')).toBe('opr');
    expect(page.current.stats.hasPickLists).toBe(false);
  });
});

it('clears the match plan, and ignores an empty one', async () => {
  saveMatchPlan(emptyPlan());
  expect(hasMatchPlan()).toBe(false);
  savePlan();
  localStorage.setItem('fieldStrategy_teleop', 'data:image/png;base64,AAAA');
  const page = await openPage();
  await waitFor(() => expect(page.current.stats.hasMatchPlan).toBe(true));
  await act(() => page.current.handleClearMatchPlan());
  expect(page.current.stats.hasMatchPlan).toBe(false);
  expect(localStorage.getItem('fieldStrategy_teleop')).toBeNull();
});

it('counts and clears downloaded data that is only in the databases', async () => {
  await saveRatings('match13Event:2027one', 'match13Season:2027');
  await saveValidation('2027one');
  saveLists('2027one');
  const page = await openPage();
  await waitFor(() => expect(page.current.stats.apiDataCount).toBe(2));
  await act(() => page.current.handleClearApiData());
  expect(page.current.stats.apiDataCount).toBe(0);
  expect(await tbaCacheDB.validationResults.count()).toBe(0);
  expect(listEvent()).toBe('2027one');
});

it('clears downloaded match results and rewards', async () => {
  const keys = ['match_results_2027one', 'matchResults_2027one', 'stakesAwarded_2027one'];
  for (const key of keys) localStorage.setItem(key, '[]');
  const page = await openPage();
  await waitFor(() => expect(page.current.stats.apiDataCount).toBe(3));
  await act(() => page.current.handleClearApiData());
  expect(keys.map(key => localStorage.getItem(key))).toEqual([null, null, null]);
});

it("clears one event's stats, ratings and selection, and keeps the other's", async () => {
  await saveScoutingEntries([createEntry('2027one'), createEntry('2027two')]);
  await saveRatings('match13Event:2027one', 'statbotics:2027two', 'match13Season:2027');
  for (const key of SELECTION_KEYS) localStorage.setItem(key, '2027one');
  expect(await getStrategySnapshots('2027one')).toHaveLength(1);

  const page = await openPage();
  await act(() => page.current.handleClearEventData('2027one'));
  expect(await getStrategySnapshots('2027one')).toHaveLength(0);
  expect(await getStrategySnapshots('2027two')).toHaveLength(1);
  expect(await statSourceDB.rows.toCollection().primaryKeys()).toEqual([
    'match13Season:2027',
    'statbotics:2027two',
  ]);
  for (const key of SELECTION_KEYS) expect(localStorage.getItem(key)).toBeNull();
});

it('leaves nothing behind after Clear All', async () => {
  await loadDemoData({ totalPoints: () => 1 } as never);
  await saveRatings('match13Event:2027one');
  await saveValidation('2027one');
  await pitDB.heldPhotos.put({ documentId: 'a', timestamp: 1, robotPhoto: 'x' });
  saveLists('2027one');
  savePlan();

  const page = await openPage();
  await act(() => page.current.handleClearAllData());
  expect(Object.keys(localStorage)).toEqual([]);
  for (const { name, tables } of databases) {
    for (const table of tables) {
      // The queue's own bookkeeping. It holds no scouting data.
      if (table.name === 'syncQueueState') continue;
      expect(await table.count(), `${name}.${table.name}`).toBe(0);
    }
  }
});
