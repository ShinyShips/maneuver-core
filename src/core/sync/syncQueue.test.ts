import Dexie from 'dexie';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, saveScoutingEntry } from '@/core/db/database';
import { useQueuedMatchCount } from '@/core/hooks/useRemoteSyncQueueHealth';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import {
  CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT,
  canonicalDocumentQueue,
  createScoutingEntryIntent,
  enqueueScoutingEntryUpsert,
} from './canonicalDocumentQueue';
import { updateEventSyncScope } from './eventSyncScope';
import { createFirebaseBackendConnection } from './firebase/firebaseArtifactCodec';
import { firebaseSupportedRemoteSyncBackend } from './firebase/firebaseSupportedBackend';
import { loadRejoinRecoveryContext } from './rejoinRecoveryPreparation';
import {
  createJoinDatasetInput,
  createRemoteSyncConnection,
  loadRemoteSyncConnection,
  saveRemoteSyncConnection,
  type RemoteSyncConnection,
} from './remoteSyncConnection';
import { syncScoutingEntries } from './remoteSyncEngine';
import { RemoteSyncDeviceRevokedError } from './remoteSyncErrors';
import { disconnectRemoteSyncDeviceIfRevoked } from './remoteSyncRevocation';
import { configureScoutProfileSyncPort } from './scoutProfileSyncPort';
import { configureSupportedRemoteSyncBackend } from './supportedRemoteSyncBackend';
import { createInMemoryRemoteSyncAdapter } from './testing/inMemoryRemoteSyncAdapter';
import { createInMemoryScoutProfileSyncPort } from './testing/inMemoryScoutProfileSyncPort';

const OLD_QUEUE_KEY = 'maneuver.remoteSync.canonicalDocumentQueue';

const match = (
  matchNumber: number,
  extra: Partial<ScoutingEntryBase<Record<string, unknown>>> = {}
): ScoutingEntryBase<Record<string, unknown>> => ({
  id: `2026test::qm${matchNumber}::3314::red`,
  eventKey: '2026test',
  matchKey: `qm${matchNumber}`,
  matchNumber,
  teamNumber: 3314,
  allianceColor: 'red',
  scoutName: 'Casey',
  timestamp: 1000 + matchNumber,
  gameData: { auto: {}, teleop: {}, endgame: {} },
  ...extra,
});

const queuedIds = async () => (await canonicalDocumentQueue.list()).map(item => item.documentId);

/** What a version before this one saved in `localStorage`. */
const oldQueue = (connection: RemoteSyncConnection, ...entries: ReturnType<typeof match>[]) =>
  JSON.stringify({
    version: 1,
    items: entries.map(entry => ({
      ...createScoutingEntryIntent(connection, entry),
      id: 'recalculated',
      writeToken: `token-${entry.timestamp}`,
      queuedAt: entry.timestamp,
      attempts: 2,
    })),
    health: { state: 'offline', pendingWrites: entries.length, lastSuccessfulSyncAt: 5 },
  });

let remote: ReturnType<typeof createInMemoryRemoteSyncAdapter>;
let connection: RemoteSyncConnection;

beforeEach(async () => {
  configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);
  configureScoutProfileSyncPort(createInMemoryScoutProfileSyncPort());
  remote = createInMemoryRemoteSyncAdapter();
  const operatorDeviceId = 'owner';
  const { datasetId } = await remote.createDataset({ displayName: 'Test', operatorDeviceId });
  const credential = await remote.createJoinCredential({ datasetId, operatorDeviceId });
  const invitation = {
    datasetId,
    datasetName: 'Test',
    credentialId: credential.credentialId,
    credentialSecret: credential.secret,
    supportedBackend: createFirebaseBackendConnection({ firebase: { projectId: 'demo-test' } }),
  };
  connection = createRemoteSyncConnection(invitation, { deviceDisplayName: 'Tablet' });
  await remote.joinDataset(createJoinDatasetInput(invitation, connection));
  saveRemoteSyncConnection(connection);
});

afterEach(async () => {
  if (!db.isOpen()) await db.open();
});

describe('saving a match', () => {
  it('saves, queues and syncs matches when localStorage is full', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    }, 20_000);
    const large = { path: 'x'.repeat(1_000_000) };
    for (let number = 1; number <= 6; number += 1) {
      await saveScoutingEntry(match(number, { gameData: large }));
    }
    expect(await db.scoutingData.count()).toBe(6);
    // More than localStorage could ever hold.
    expect(JSON.stringify(await canonicalDocumentQueue.list()).length).toBeGreaterThan(5_500_000);

    setItem.mockRestore();
    expect((await syncScoutingEntries(remote)).pushedCount).toBe(6);
    expect(await queuedIds()).toEqual([]);
  });

  it('saves neither the match nor its place in the queue if one of them fails', async () => {
    const workAvailable = vi.fn();
    window.addEventListener(CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT, workAvailable);
    const fail = () => {
      throw new Error('No room');
    };
    db.syncQueue.hook('creating', fail);
    try {
      await expect(saveScoutingEntry(match(1))).rejects.toThrow('No room');
    } finally {
      db.syncQueue.hook('creating').unsubscribe(fail);
    }
    expect(await db.scoutingData.count()).toBe(0);
    expect(await queuedIds()).toEqual([]);
    expect(workAvailable).not.toHaveBeenCalled();

    await saveScoutingEntry(match(1));
    expect(await queuedIds()).toEqual([match(1).id]);
    expect(workAvailable).toHaveBeenCalledTimes(1);
    window.removeEventListener(CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT, workAvailable);
  });

  it('announces new work only once another reader can see it', async () => {
    let seen: Promise<string[]> | undefined;
    const read = () => void (seen = queuedIds());
    window.addEventListener(CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT, read);
    await saveScoutingEntry(match(1));
    window.removeEventListener(CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT, read);
    expect(await seen).toEqual([match(1).id]);
  });

  it('still saves a broken match from an old import, but does not queue it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const broken = { ...match(1), eventKey: undefined } as unknown as ReturnType<typeof match>;
    await saveScoutingEntry(broken);
    expect(await db.scoutingData.count()).toBe(1);
    expect(await queuedIds()).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });
});

describe('updating from a version that queued in localStorage', () => {
  it('keeps matches and unsent work, then sends that work', async () => {
    db.close();
    await Dexie.delete('MatchScoutingDB');
    const old = new Dexie('MatchScoutingDB');
    old.version(3).stores({
      scoutingData:
        'id, teamNumber, matchNumber, allianceColor, scoutName, eventKey, matchKey, timestamp, isCorrected, [teamNumber+eventKey], [scoutName+eventKey+matchNumber]',
      strategySnapshots: 'id, teamNumber, eventKey, updatedAt, cacheVersion, [teamNumber+eventKey]',
      strategyCacheMetadata: 'id, version, updatedAt',
    });
    await old.table('scoutingData').bulkPut([match(1), match(2)]);
    old.close();
    localStorage.setItem(OLD_QUEUE_KEY, oldQueue(connection, match(1), match(2)));

    await db.open();
    expect(await db.scoutingData.count()).toBe(2);
    expect(await canonicalDocumentQueue.getHealth()).toMatchObject({
      pendingWrites: 2,
      lastSuccessfulSyncAt: 5,
    });
    expect((await canonicalDocumentQueue.list()).map(item => item.attempts)).toEqual([2, 2]);
    expect(localStorage.getItem(OLD_QUEUE_KEY)).toBeNull();
    expect((await syncScoutingEntries(remote)).pushedCount).toBe(2);
    expect(await queuedIds()).toEqual([]);
  });

  it('keeps the old copy until its contents are saved', async () => {
    const saved = oldQueue(connection, match(1));
    localStorage.setItem(OLD_QUEUE_KEY, saved);
    const fail = () => {
      throw new Error('No room');
    };
    db.syncQueue.hook('creating', fail);
    await expect(canonicalDocumentQueue.list()).rejects.toThrow('No room');
    db.syncQueue.hook('creating').unsubscribe(fail);
    expect(localStorage.getItem(OLD_QUEUE_KEY)).toBe(saved);
    expect(await queuedIds()).toEqual([match(1).id]);
    expect(localStorage.getItem(OLD_QUEUE_KEY)).toBeNull();
  });

  it('takes work from an old version still open in another tab, but never an older copy', async () => {
    await saveScoutingEntry(match(1, { comments: 'Newest' }));
    localStorage.setItem(OLD_QUEUE_KEY, oldQueue(connection, match(1), match(2)));
    const items = await canonicalDocumentQueue.list({ documentType: 'match-scouting-entry' });
    expect(items.map(item => item.documentId).sort()).toEqual([match(1).id, match(2).id]);
    expect(items.find(item => item.documentId === match(1).id)).toMatchObject({
      document: { payload: { comments: 'Newest' } },
    });
  });
});

it('shows changes made in another tab', async () => {
  const { result } = renderHook(() => useQueuedMatchCount());
  await waitFor(() => expect(result.current).toBe(0));
  // Another tab writes to the shared database, so this tab only gets the storage event.
  const [item] = [createScoutingEntryIntent(connection, match(1))];
  await db.syncQueue.put({ ...item!, id: 'other-tab', queuedAt: 1, attempts: 0 });
  window.dispatchEvent(new StorageEvent('storage', { key: 'maneuver.remoteSync.queueChanged' }));
  await waitFor(() => expect(result.current).toBe(1));
});

it('keeps work queued while a removed device is being disconnected', async () => {
  await saveScoutingEntry(match(1));
  // Queue another match right after the first copy of the queue is made.
  let late: Promise<void> | undefined;
  const queueLate = () => void (late ??= enqueueScoutingEntryUpsert(match(2)));
  window.addEventListener('remoteSyncRejoinRecoveryChanged', queueLate);
  const revoked = new RemoteSyncDeviceRevokedError(connection.datasetId);
  expect(await disconnectRemoteSyncDeviceIfRevoked(revoked, connection)).toBe(true);
  window.removeEventListener('remoteSyncRejoinRecoveryChanged', queueLate);
  await late;
  expect(loadRemoteSyncConnection()).toBeNull();
  expect(await queuedIds()).toEqual([]);
  expect(
    loadRejoinRecoveryContext()
      ?.queuedDocuments.map(document => document.documentId)
      .sort()
  ).toEqual([match(1).id, match(2).id]);
});

it('queues matches for a newly added event before syncing it', async () => {
  saveRemoteSyncConnection({
    ...connection,
    eventSyncScope: { mode: 'selected', eventKeys: ['2026other'] },
  });
  await saveScoutingEntry(match(1));
  expect(await queuedIds()).toEqual([]);

  const workAvailable = vi.fn();
  let queuedWhenSaved: Promise<string[]> | undefined;
  const onConnection = () => void (queuedWhenSaved = queuedIds());
  window.addEventListener(CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT, workAvailable);
  window.addEventListener('remoteSyncConnectionChanged', onConnection);
  await updateEventSyncScope(['2026other', '2026test']);
  window.removeEventListener(CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT, workAvailable);
  window.removeEventListener('remoteSyncConnectionChanged', onConnection);

  expect(await queuedWhenSaved).toEqual([match(1).id]);
  expect(workAvailable).not.toHaveBeenCalled();
});
