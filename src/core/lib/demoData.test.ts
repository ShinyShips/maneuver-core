import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  db,
  loadAllPitScoutingEntries,
  saveReportedAuto,
  savePitScoutingEntry,
  saveScoutingEntry,
} from '@/core/db/database';
import { defenseIn } from '@/core/lib/defense';
import { clearDemoData, hasDemoData, loadDemoData, loadDemoSchedule } from '@/core/lib/demoData';
import { createRecord, loadPickLists, savePickLists } from '@/core/lib/pickListStorage';
import { DEMO_EVENT_KEY, DEMO_SCOUTS, isDemoRecord, isDemoScout } from '@/core/lib/demoEvent';
import { loadSchedule, saveSchedule } from '@/core/lib/matchScheduleStorage';
import { getCachedTBAEventMatches } from '@/core/lib/tbaCache';
import {
  canonicalDocumentQueue,
  configurePitReportSyncPort,
  configureScoutProfileSyncPort,
} from '@/core/sync';
import { createPitReportSyncAdapter } from '@/core/db/pitReportSyncAdapter';
import { updateEventSyncScope } from '@/core/sync/eventSyncScope';
import { createFirebaseBackendConnection } from '@/core/sync/firebase/firebaseArtifactCodec';
import { firebaseSupportedRemoteSyncBackend } from '@/core/sync/firebase/firebaseSupportedBackend';
import { collectLocalWorkForJoin } from '@/core/sync/joinLocalWork';
import {
  createRemoteSyncConnection,
  saveRemoteSyncConnection,
  type RemoteSyncConnection,
} from '@/core/sync/remoteSyncConnection';
import {
  captureRejoinRecoveryContext,
  loadRejoinRecoveryContext,
  preservePostRejoinRecoveryData,
} from '@/core/sync/rejoinRecoveryPreparation';
import { configureSupportedRemoteSyncBackend } from '@/core/sync/supportedRemoteSyncBackend';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { createScoutProfileSyncAdapter, gamificationDB } from '@/game-template/gamification';
import { scoringCalculations } from '@/game-template/scoring';

vi.setConfig({ testTimeout: 30_000 });

const season = {
  totalPoints: (entry: ScoutingEntryBase) =>
    scoringCalculations.calculateTotalPoints(entry as never),
};

const byHand = (eventKey: string, scoutName = 'Casey', teamNumber = 3314) => ({
  id: `${eventKey}::qm1::${teamNumber}::red`,
  eventKey,
  matchKey: 'qm1',
  matchNumber: 1,
  teamNumber,
  allianceColor: 'red' as const,
  scoutName,
  timestamp: Date.now(),
  gameData: { auto: {}, teleop: {}, endgame: {} },
});
const pitByHand = (eventKey: string, scoutName = 'Casey', teamNumber = 3314) => ({
  id: `pit-${teamNumber}-${eventKey}`,
  eventKey,
  teamNumber,
  scoutName,
  timestamp: Date.now(),
  gameData: {},
});
const scoutProfile = (name: string) => ({
  name,
  stakes: 5,
  stakesFromPredictions: 0,
  totalPredictions: 0,
  correctPredictions: 0,
  currentStreak: 0,
  longestStreak: 0,
  detailedCommentsCount: 0,
  createdAt: 1,
  lastUpdated: Date.now(),
});

beforeEach(async () => {
  await Promise.all([gamificationDB.scouts.clear(), gamificationDB.predictions.clear()]);
});

describe('demo data', () => {
  it('loads a whole event without any code from the season', async () => {
    await loadDemoData(season);
    const entries = (await db.scoutingData.toArray()).filter(
      ({ eventKey }) => eventKey === DEMO_EVENT_KEY
    );
    expect(entries).toHaveLength(75 * 6);
    expect(entries.every(isDemoRecord)).toBe(true);
    expect(await loadAllPitScoutingEntries()).toHaveLength(30);

    const schedule = loadSchedule(DEMO_EVENT_KEY);
    expect(schedule).toHaveLength(60);
    const played = new Map<string, number>();
    for (const { redAlliance, blueAlliance } of schedule) {
      const teams = [...redAlliance, ...blueAlliance];
      expect(new Set(teams).size).toBe(6);
      for (const team of teams) played.set(team, (played.get(team) ?? 0) + 1);
    }
    expect([...played.values()]).toEqual(Array(30).fill(12));

    const average = (first: number) => {
      const points = entries
        .filter(({ teamNumber }) => teamNumber >= first && teamNumber < first + 1000)
        .map(season.totalPoints);
      return points.reduce((sum, value) => sum + value, 0) / points.length;
    };
    expect(average(1000)).toBeGreaterThan(average(4000) * 1.5);

    // The bracket only makes sense if the winner of a match is the one that plays on.
    const official = await getCachedTBAEventMatches(DEMO_EVENT_KEY, true);
    expect(official).toHaveLength(75);
    const winner = (key: string) =>
      official.find(match => match.key === `${DEMO_EVENT_KEY}_${key}`)?.winning_alliance;
    expect([winner('sf2m1'), winner('sf11m1'), winner('f1m2')]).toEqual(['blue', 'red', 'red']);

    const scouts = await gamificationDB.scouts.toArray();
    expect(scouts.map(({ name }) => name).sort()).toEqual([...DEMO_SCOUTS].sort());
    for (const { name, totalPredictions } of scouts) {
      const saved = await gamificationDB.predictions.where('scoutName').equals(name).count();
      expect(saved).toBe(totalPredictions);
    }
    expect(localStorage.getItem('eventKey')).toBe(DEMO_EVENT_KEY);
    expect(localStorage.getItem('currentScout')).toBe(DEMO_SCOUTS[0]);
  });

  it('uses what the season adds', async () => {
    await loadDemoData({
      ...season,
      gameData: ({ tier }) => ({ auto: { tier }, teleop: {}, endgame: {} }),
      pitData: ({ tier }) => ({ tier }),
      scoreBreakdown: entries => ({ robots: entries.length }),
    });
    expect((await db.scoutingData.where('teamNumber').equals(1000).first())?.gameData).toEqual({
      auto: { tier: 'elite' },
      teleop: {},
      endgame: {},
    });
    expect((await loadAllPitScoutingEntries())[0]?.gameData).toHaveProperty('tier');
    expect((await getCachedTBAEventMatches(DEMO_EVENT_KEY, true))[0]?.score_breakdown).toEqual({
      red: { robots: 3 },
      blue: { robots: 3 },
    });
  });

  it('is cleared completely, and nothing else is', async () => {
    await saveScoutingEntry(byHand('2027txda'));
    // Neither a demo scout at a real event nor an event with "demo" in its name is demo data.
    await saveScoutingEntry(byHand('2027txda', DEMO_SCOUTS[0], 254));
    await saveScoutingEntry(byHand('2027demo'));
    await savePitScoutingEntry(pitByHand('2027txda'));
    await gamificationDB.scouts.put(scoutProfile('Casey'));
    localStorage.setItem('scoutsList', '["Casey"]');
    localStorage.setItem('currentScout', 'Casey');
    localStorage.setItem('playerStation', 'blue-2');
    localStorage.setItem('eventsList', '["2027txda"]');
    localStorage.setItem('customEventsList', '["2027demo"]');
    localStorage.setItem('pit_assignments_2027demo', '[]');
    const before = JSON.stringify(Object.entries(localStorage).sort());

    await loadDemoData(season);
    expect(await hasDemoData()).toBe(true);
    expect(localStorage.getItem('currentScout')).toBe('Casey');
    expect(localStorage.getItem('playerStation')).toBe('blue-2');
    await saveScoutingEntry(byHand(DEMO_EVENT_KEY));
    localStorage.setItem(`pit_assignments_${DEMO_EVENT_KEY}`, '[]');
    localStorage.setItem('matchStrategyEventFilter', DEMO_EVENT_KEY);
    await clearDemoData();

    expect(await hasDemoData()).toBe(false);
    expect((await db.scoutingData.toArray()).map(({ id }) => id).sort()).toEqual([
      '2027demo::qm1::3314::red',
      '2027txda::qm1::254::red',
      '2027txda::qm1::3314::red',
    ]);
    expect(await loadAllPitScoutingEntries()).toHaveLength(1);
    expect(await gamificationDB.scouts.toCollection().primaryKeys()).toEqual(['Casey']);
    expect(await gamificationDB.predictions.count()).toBe(0);
    expect(await getCachedTBAEventMatches(DEMO_EVENT_KEY, true)).toEqual([]);
    localStorage.removeItem('event_history');
    expect(JSON.stringify(Object.entries(localStorage).sort())).toBe(before);
  });

  it('leaves the schedule of a real event alone when there is nothing to clear', async () => {
    saveSchedule(
      [{ matchNum: 1, redAlliance: ['1', '2', '3'], blueAlliance: ['4', '5', '6'] }],
      '2027txda'
    );
    await clearDemoData();
    expect(loadSchedule('2027txda')).toHaveLength(1);
  });

  it('can be only the schedule, which is the same on every device', async () => {
    await loadDemoSchedule();
    const first = loadSchedule(DEMO_EVENT_KEY);
    expect(first).toHaveLength(60);
    expect(await hasDemoData()).toBe(true);
    expect(await db.scoutingData.count()).toBe(0);
    await loadDemoSchedule();
    expect(loadSchedule(DEMO_EVENT_KEY)).toEqual(first);
    expect((await getCachedTBAEventMatches(DEMO_EVENT_KEY, true))[0]?.winning_alliance).toBe('');
  });
});

describe('with Remote Sync', () => {
  const connect = () => {
    configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);
    const connection = createRemoteSyncConnection(
      {
        datasetId: 'team',
        datasetName: 'Team',
        credentialId: 'credential',
        credentialSecret: 'secret',
        supportedBackend: createFirebaseBackendConnection({ firebase: { projectId: 'demo-test' } }),
      },
      { deviceDisplayName: 'Tablet' }
    );
    saveRemoteSyncConnection(connection);
    return connection;
  };
  const queued = async () =>
    (await canonicalDocumentQueue.list()).map(({ documentId }) => documentId).sort();
  const settle = () => new Promise(resolve => setTimeout(resolve, 50));
  let connection: RemoteSyncConnection;
  let disconnect: () => void;

  beforeEach(() => {
    const stops = [
      configureScoutProfileSyncPort(createScoutProfileSyncAdapter()),
      configurePitReportSyncPort(createPitReportSyncAdapter()),
    ];
    disconnect = () => stops.forEach(stop => stop());
    connection = connect();
    return () => disconnect();
  });

  it('sends none of it, but does send what a person scouts there', async () => {
    await loadDemoData(season);
    await saveReportedAuto({ teamNumber: 1000, eventKey: DEMO_EVENT_KEY, scoutName: 'Casey' }, {
      id: 'a',
      name: 'Auto',
      updatedAt: 1,
      path: [],
    } as never);
    await settle();
    expect(await queued()).toEqual([]);

    const mine = byHand(DEMO_EVENT_KEY);
    await saveScoutingEntry(mine);
    await savePitScoutingEntry(pitByHand(DEMO_EVENT_KEY));
    expect(await queued()).toEqual([`${DEMO_EVENT_KEY}:3314`, mine.id]);
    await clearDemoData();
    await settle();
    expect(await queued()).toEqual([]);
  });

  it('leaves it out when a device joins, adds an event or rejoins', async () => {
    await loadDemoData(season);
    const mine = byHand('2027txda');
    await saveScoutingEntry(mine);
    await canonicalDocumentQueue.clear();
    expect((await collectLocalWorkForJoin(connection)).map(({ documentId }) => documentId)).toEqual(
      [mine.id]
    );

    // Syncing fewer events removes other events from the device, but the demo was never shared.
    const entries = await db.scoutingData.count();
    saveRemoteSyncConnection({
      ...connection,
      eventSyncScope: { mode: 'selected', eventKeys: ['2027other', '2027txda'] },
    });
    expect(await updateEventSyncScope(['2027txda'])).toMatchObject({ status: 'applied' });
    expect(await db.scoutingData.count()).toBe(entries);
    await updateEventSyncScope(undefined);
    expect(await queued()).toEqual([]);

    await captureRejoinRecoveryContext(connection);
    await loadDemoData(season);
    const later = { ...byHand('2027txda', 'Casey', 118), timestamp: Date.now() + 1000 };
    await saveScoutingEntry(later);
    await preservePostRejoinRecoveryData(connect());
    expect(
      loadRejoinRecoveryContext()?.queuedDocuments.map(({ documentId }) => documentId)
    ).toEqual([later.id]);
    expect(await hasDemoData()).toBe(true);
  });
});

it('knows its own scouts however the name was typed', () => {
  expect(isDemoScout(' demo riley ')).toBe(true);
  expect(isDemoScout('Riley')).toBe(false);
});

it('has robots that defended an opponent from their own match', async () => {
  await loadDemoData(season);
  const entries = await db.scoutingData.toArray();
  const defenders = entries.filter(entry => defenseIn(entry).length > 0);
  expect(defenders.length).toBeGreaterThan(0);
  for (const defender of defenders) {
    const opponents = entries
      .filter(
        ({ eventKey, matchKey, allianceColor }) =>
          eventKey === defender.eventKey &&
          matchKey === defender.matchKey &&
          allianceColor !== defender.allianceColor
      )
      .map(({ teamNumber }) => teamNumber);
    // The later events only have two teams, so their opponents weren't scouted.
    if (defender.eventKey !== DEMO_EVENT_KEY) continue;
    for (const { team } of defenseIn(defender)) expect(opponents).toContain(team);
  }
});

it('clears practice pick lists, but not real ones', async () => {
  const save = (eventKey: string) =>
    savePickLists({ record: { ...createRecord(), eventKey, doNotPick: [9] }, history: [] });
  save('demo');
  await clearDemoData();
  expect(loadPickLists().record.doNotPick).toEqual([]);
  save('2027test');
  await clearDemoData();
  expect(loadPickLists().record.doNotPick).toEqual([9]);
});
