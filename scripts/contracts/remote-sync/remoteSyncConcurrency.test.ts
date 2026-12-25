import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  installBrowserTestEnvironment,
  MemoryStorage,
} from '../../remote-sync-test-browser-env.mjs';
import { __resetRemoteSyncContractDb, db } from './fake-database';
import {
  configureScoutProfileSyncPort,
  createInMemoryRemoteSyncAdapter,
  createJoinDatasetInput,
  createRemoteSyncConnection,
  loadPendingScoutNameCollisions,
  resolveScoutNameCollision,
  saveRemoteSyncConnection,
  ScoutNameCollisionError,
  syncScoutingEntries,
  updateEventSyncScope,
} from '@/core/sync';
import { createInMemoryScoutProfileSyncPort } from '@/core/sync/testing/inMemoryScoutProfileSyncPort';
import { createFirebaseBackendConnection } from '@/core/sync/firebase/firebaseArtifactCodec';
import { firebaseSupportedRemoteSyncBackend } from '@/core/sync/firebase/firebaseSupportedBackend';
import { configureSupportedRemoteSyncBackend } from '@/core/sync/supportedRemoteSyncBackend';
import {
  createScoutProfileSyncDocumentCandidate,
  type ScoutProfileSyncPayload,
} from '@/core/sync/scoutProfileDocuments';
import type { JoinedDatasetClient, PullChangesInput } from '@/core/sync/types';
import { loadSyncCursor } from '@/core/sync/remoteSyncCursor';
import { testScoutProfileClaims } from './scoutProfileClaims.test';

async function fixture(eventKeys?: string[]) {
  installBrowserTestEnvironment(new MemoryStorage());
  __resetRemoteSyncContractDb();
  configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);
  const adapter = createInMemoryRemoteSyncAdapter();
  const dataset = await adapter.createDataset({
    displayName: 'Race',
    operatorDeviceId: 'operator',
  });
  const credential = await adapter.createJoinCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId: 'operator',
  });
  const invitation = {
    datasetId: dataset.datasetId,
    datasetName: dataset.displayName,
    credentialId: credential.credentialId,
    credentialSecret: credential.secret,
    supportedBackend: createFirebaseBackendConnection({ firebase: { projectId: 'race' } }),
  };
  const connection = createRemoteSyncConnection(invitation, {
    deviceDisplayName: 'Device A',
    eventKeys,
  });
  saveRemoteSyncConnection(connection);
  await adapter.joinDataset(createJoinDatasetInput(invitation, connection));
  await adapter.joinDataset({
    ...createJoinDatasetInput(invitation, connection),
    deviceId: 'device-b',
  });
  const profiles = createInMemoryScoutProfileSyncPort();
  configureScoutProfileSyncPort(profiles);
  return { adapter, dataset, connection, profiles };
}

function intercept<K extends keyof JoinedDatasetClient>(
  adapter: JoinedDatasetClient,
  method: K,
  replacement: JoinedDatasetClient[K]
): JoinedDatasetClient {
  return new Proxy(adapter, {
    get(target, key: keyof JoinedDatasetClient) {
      if (key === method) return replacement;
      return target[key]?.bind(target);
    },
  });
}

function profile(comments: number): ScoutProfileSyncPayload {
  return {
    scout: {
      name: 'Casey',
      stakes: 0,
      stakesFromPredictions: 0,
      totalPredictions: 0,
      correctPredictions: 0,
      currentStreak: 0,
      longestStreak: 0,
      detailedCommentsCount: comments,
      createdAt: 1,
      lastUpdated: 1,
    },
    predictions: [],
    achievements: [],
  };
}

for (const decision of ['join-existing', 'use-another-name'] as const) {
  await test(`concurrent first profile uploads require an explicit ${decision} decision`, async () => {
    const { adapter, dataset, profiles } = await fixture();
    await profiles.saveLocalProfile(profile(1));
    const racingAdapter = intercept(adapter, 'pushDocuments', async input => {
      await adapter.pushDocuments({
        datasetId: dataset.datasetId,
        deviceId: 'device-b',
        documents: [createScoutProfileSyncDocumentCandidate(profile(8))],
      });
      return adapter.pushDocuments(input);
    });

    await assert.rejects(syncScoutingEntries(racingAdapter), ScoutNameCollisionError);
    assert.equal((await profiles.loadProfile('Casey'))?.scout.detailedCommentsCount, 1);
    const [collision] = loadPendingScoutNameCollisions(dataset.datasetId);
    assert.ok(collision, 'the UI has an explicit collision to resolve');
    const remote = await adapter.pullChanges({
      datasetId: dataset.datasetId,
      deviceId: 'device-b',
      afterCursor: 0,
    });
    assert.equal(
      remote.changes.length,
      1,
      'the conflicting upload must not mutate the remote profile'
    );

    await resolveScoutNameCollision({ ...collision, decision, replacementName: 'Other Casey' });
    await syncScoutingEntries(adapter);
    assert.deepEqual(loadPendingScoutNameCollisions(dataset.datasetId), []);
    assert.equal((await profiles.loadProfile('Casey'))?.scout.detailedCommentsCount, 8);
    if (decision === 'use-another-name') {
      assert.equal((await profiles.loadProfile('Other Casey'))?.scout.detailedCommentsCount, 1);
    }
  });
}

await test('a profile upload can retry after its successful response is lost', async () => {
  const { adapter, profiles } = await fixture();
  await profiles.saveLocalProfile(profile(1));
  const lostResponse = intercept(adapter, 'pushDocuments', async input => {
    await adapter.pushDocuments(input);
    throw new Error('Response lost');
  });
  await assert.rejects(syncScoutingEntries(lostResponse), /Response lost/);
  await syncScoutingEntries(adapter);
  assert.deepEqual(loadPendingScoutNameCollisions(), []);
  assert.equal((await profiles.loadProfile('Casey'))?.scout.detailedCommentsCount, 1);
});

for (const pullNumber of [1, 2]) {
  await test(`scope widening during pull ${pullNumber} preserves catch-up for newly included history`, async () => {
    const { adapter, dataset, profiles } = await fixture(['2026miket']);
    const entry = {
      id: '2026oncmp::qm1::3314::red',
      scoutName: 'Scout A',
      teamNumber: 3314,
      matchNumber: 1,
      eventKey: '2026oncmp',
      matchKey: 'qm1',
      allianceColor: 'red' as const,
      timestamp: 1000,
      comments: 'other event',
      gameData: {},
    };
    await adapter.pushDocuments({
      datasetId: dataset.datasetId,
      deviceId: 'device-b',
      documents: [
        {
          documentId: entry.id,
          documentType: 'match-scouting-entry',
          scopeKey: entry.eventKey,
          tombstone: false,
          payload: entry,
        },
      ],
    });
    await syncScoutingEntries(adapter);
    assert.equal(await db.scoutingData.count(), 0);
    // A read-only poll has one pull. Queue a real write to exercise the post-push race.
    if (pullNumber === 2) await profiles.saveLocalProfile(profile(1));
    let pulls = 0;
    const racingAdapter = intercept(
      adapter,
      'pullChanges',
      async <TPayload>(input: PullChangesInput) => {
        const result = await adapter.pullChanges<TPayload>(input);
        if (++pulls === pullNumber) await updateEventSyncScope(['2026miket', '2026oncmp']);
        return result;
      }
    );
    await syncScoutingEntries(racingAdapter).catch(error => {
      assert.match(error.message, /scope.*changed/i);
    });
    assert.equal(pulls, pullNumber, 'the intended scope change ran');
    assert.equal(
      loadSyncCursor(dataset.datasetId),
      0,
      'stale sync cannot overwrite the cursor reset'
    );
    await syncScoutingEntries(adapter);
    assert.deepEqual(
      (await db.scoutingData.toArray()).map(record => record.id),
      [entry.id]
    );
  });
}

const claims = await fixture();
await testScoutProfileClaims({
  first: { client: claims.adapter, deviceId: claims.connection.deviceId },
  second: { client: claims.adapter, deviceId: 'device-b' },
  datasetId: claims.dataset.datasetId,
  backend: 'in-memory',
});
