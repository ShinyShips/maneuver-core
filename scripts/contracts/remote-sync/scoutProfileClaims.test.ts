import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JoinedDatasetClient } from '@/core/sync/types';

/** Shared behavioral checks for the in-memory protocol and real Firebase transactions. */
export async function testScoutProfileClaims({
  first,
  second,
  datasetId,
  backend,
  corruptProfile,
}: {
  first: { client: JoinedDatasetClient; deviceId: string };
  second: { client: JoinedDatasetClient; deviceId: string };
  datasetId: string;
  backend: string;
  /** Overwrites the shared copy with a broken one, as a client that skips the app could. */
  corruptProfile?: (documentId: string, deviceId: string) => Promise<void>;
}) {
  await test(`${backend}: concurrent first-use claims commit only one scout identity`, async () => {
    const documentId = 'concurrent claim';
    const documents = [
      {
        documentId,
        documentType: 'scout-profile' as const,
        tombstone: false,
        payload: {
          scout: {
            name: 'Concurrent Claim',
            stakes: 0,
            stakesFromPredictions: 0,
            totalPredictions: 0,
            correctPredictions: 0,
            currentStreak: 0,
            longestStreak: 0,
            detailedCommentsCount: 1,
            createdAt: 1,
            lastUpdated: 1,
          },
          predictions: [],
          achievements: [],
        },
      },
    ];
    const claim = { datasetId, documents, unboundScoutProfileIds: [documentId] };
    const contenders = [first, second];
    const results = await Promise.allSettled(
      contenders.map(({ client, deviceId }) => client.pushDocuments({ ...claim, deviceId }))
    );
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    const rejected = results.find(result => result.status === 'rejected');
    assert.ok(rejected && rejected.status === 'rejected');
    assert.equal(rejected.reason.name, 'ScoutProfileClaimConflictError', String(rejected.reason));
    const winner = contenders[results.findIndex(result => result.status === 'fulfilled')];
    const loser = contenders[results.findIndex(result => result.status === 'rejected')];
    assert.ok(winner && loser);

    await winner.client.pushDocuments({ ...claim, deviceId: winner.deviceId });
    const history = await winner.client.pullChanges({
      datasetId,
      deviceId: winner.deviceId,
      afterCursor: 0,
      pageSize: 1000,
    });
    const profileChanges = history.changes.filter(change => change.documentId === documentId);
    assert.equal(profileChanges.length, 2, 'the same device can replay a lost response');
    assert.ok(
      profileChanges.every(change => change.document.updatedByDeviceId === winner.deviceId)
    );

    await loser.client.pushDocuments({ datasetId, deviceId: loser.deviceId, documents });
    const accepted = await loser.client.pullChanges({
      datasetId,
      deviceId: loser.deviceId,
      afterCursor: history.nextCursor,
    });
    assert.equal(
      accepted.changes.at(-1)?.document.updatedByDeviceId,
      loser.deviceId,
      'an explicitly accepted existing identity can merge normally'
    );

    if (!corruptProfile) return;
    // Either device can win the claim. A device may replace its own broken write, so
    // the other one must make it for the winner's claim to conflict.
    await corruptProfile(documentId, loser.deviceId);
    await assert.rejects(
      winner.client.pushDocuments({ ...claim, deviceId: winner.deviceId }),
      error => error instanceof Error && error.name === 'ScoutProfileClaimConflictError',
      'a broken profile still holds its name'
    );
    const { committed } = await loser.client.pushDocuments({
      datasetId,
      deviceId: loser.deviceId,
      documents,
    });
    assert.deepEqual(
      committed[0]?.payload,
      documents[0]?.payload,
      'a valid copy from the linked scout replaces the broken profile'
    );
  });
}
