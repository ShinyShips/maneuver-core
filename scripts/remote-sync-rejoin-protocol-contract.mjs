import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  appType: 'custom',
  configFile: false,
  logLevel: 'error',
  root: process.cwd(),
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true },
});

try {
  const { createInMemoryRemoteSyncAdapter } = await vite.ssrLoadModule(
    '/src/core/sync/testing/inMemoryRemoteSyncAdapter.ts'
  );
  const { InMemoryRejoinRecoveryProtocolStore } = await vite.ssrLoadModule(
    '/src/core/sync/testing/inMemoryRejoinRecoveryProtocolStore.ts'
  );
  let authorizationCompleted = false;
  class AuthorizationGuardedBatchMap extends Map {
    values() {
      assert.equal(
        authorizationCompleted,
        true,
        'Rejoin batch contents must not be read before Cleanup authority is accepted'
      );
      return super.values();
    }
  }
  const guardedStore = new InMemoryRejoinRecoveryProtocolStore({
    loadDataset: datasetId =>
      datasetId === 'authorization-order-contract'
        ? {
            devices: new Map(),
            cleanupCapabilities: new Map(),
            currentDocuments: new Map(),
            changes: [],
            rejoinRecoveryBatches: new AuthorizationGuardedBatchMap(),
            cursor: 0,
          }
        : undefined,
  });
  await guardedStore.readBatches(
    'authorization-order-contract',
    undefined,
    () => {
      authorizationCompleted = true;
    }
  );
  const adapter = createInMemoryRemoteSyncAdapter();
  const operatorDeviceId = 'rejoin-contract-operator';
  const dataset = await adapter.createDataset({
    displayName: 'Rejoin recovery protocol contract dataset',
    operatorDeviceId,
  });
  const joinCredential = await adapter.createJoinCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId,
  });
  const artifact = {
    protocolVersion: 1,
    backend: 'firebase',
    datasetId: dataset.datasetId,
    datasetName: dataset.displayName,
    credentialId: joinCredential.credentialId,
    credentialSecret: joinCredential.secret,
    firebase: { projectId: 'rejoin-contract' },
    recommendedDefaults: { queueMode: 'local-first' },
  };

  for (const [deviceId, displayName] of [
    ['rejoin-reviewer-a', 'Rejoin reviewer A'],
    ['rejoin-reviewer-b', 'Rejoin reviewer B'],
    ['rejoin-ordinary-device', 'Rejoin ordinary device'],
    ['rejoin-revoked-device', 'Rejoin revoked device'],
  ]) {
    await adapter.joinDataset({ artifact, deviceId, deviceDisplayName: displayName });
  }

  const cleanupCredential = await adapter.createCleanupCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId,
  });
  for (const deviceId of ['rejoin-reviewer-a', 'rejoin-reviewer-b']) {
    await adapter.provisionCleanupAuthority({
      datasetId: dataset.datasetId,
      deviceId,
      credentialId: cleanupCredential.credentialId,
      credentialSecret: cleanupCredential.secret,
    });
  }

  await adapter.revokeJoinedDevice({
    datasetId: dataset.datasetId,
    actorDeviceId: 'rejoin-reviewer-a',
    targetDeviceId: 'rejoin-revoked-device',
  });
  await adapter.joinDataset({
    artifact,
    deviceId: 'rejoin-recovered-device',
    deviceDisplayName: 'Rejoin recovered device',
  });

  const firstDocument = recoveryDocument('rejoin-document-a', 1_000);
  const secondDocument = recoveryDocument('rejoin-document-b', 2_000);
  await assert.rejects(
    () =>
      adapter.submitRejoinRecoveryBatch({
        datasetId: dataset.datasetId,
        deviceId: 'rejoin-recovered-device',
        revokedDeviceId: 'rejoin-revoked-device',
        documents: [firstDocument, { ...firstDocument, payload: { ...firstDocument.payload } }],
      }),
    /duplicate Canonical document target/,
    'one Rejoin recovery batch cannot contain two review entries for the same Canonical document'
  );

  const batch = await adapter.submitRejoinRecoveryBatch({
    datasetId: dataset.datasetId,
    deviceId: 'rejoin-recovered-device',
    revokedDeviceId: 'rejoin-revoked-device',
    documents: [firstDocument, secondDocument],
  });
  assert.equal(
    (
      await adapter.getSubmittedRejoinRecoveryBatch({
        datasetId: dataset.datasetId,
        deviceId: 'rejoin-recovered-device',
        batchId: batch.batchId,
      })
    ).batchId,
    batch.batchId,
    'the submitting device can safely read status for its own Rejoin recovery batch'
  );
  await assert.rejects(
    () =>
      adapter.getSubmittedRejoinRecoveryBatch({
        datasetId: dataset.datasetId,
        deviceId: 'rejoin-ordinary-device',
        batchId: batch.batchId,
      }),
    /was not submitted by Remote sync device/,
    'a joined device cannot read another device Rejoin recovery batch through the status seam'
  );
  await assert.rejects(
    () =>
      adapter.listRejoinRecoveryBatches({
        datasetId: dataset.datasetId,
        deviceId: 'rejoin-ordinary-device',
      }),
    /cleanup authority/,
    'ordinary joined devices cannot inspect Rejoin recovery batches'
  );
  assert.deepEqual(
    (
      await adapter.listRejoinRecoveryBatches({
        datasetId: dataset.datasetId,
        deviceId: 'rejoin-reviewer-b',
      })
    ).map(candidate => candidate.batchId),
    [batch.batchId],
    'the same team Cleanup credential can provision independent reviewer devices'
  );

  const preview = await adapter.previewRejoinRecoveryBatch({
    datasetId: dataset.datasetId,
    deviceId: 'rejoin-reviewer-a',
    batchId: batch.batchId,
  });
  assert.deepEqual(
    preview.entries.map(entry => entry.previewStatus),
    ['smart-merge', 'smart-merge'],
    'the privileged interface previews every pending entry before review'
  );

  await assert.rejects(
    () =>
      adapter.reviewRejoinRecoveryBatch({
        datasetId: dataset.datasetId,
        deviceId: 'rejoin-reviewer-a',
        batchId: batch.batchId,
        decisions: [
          {
            entryId: batch.entries[0].entryId,
            action: 'approve',
            resolution: 'smart-merge',
          },
          { entryId: 'missing-entry', action: 'reject' },
        ],
      }),
    /entry not found/,
    'an invalid later decision rejects the entire Rejoin recovery transaction plan'
  );
  assert.equal(
    (await adapter.getDatasetHealth(dataset.datasetId)).currentCursor,
    0,
    'a rejected multi-entry review does not publish an earlier planned document'
  );
  assert.deepEqual(
    (
      await adapter.previewRejoinRecoveryBatch({
        datasetId: dataset.datasetId,
        deviceId: 'rejoin-reviewer-a',
        batchId: batch.batchId,
      })
    ).batch.entries.map(entry => entry.status),
    ['pending', 'pending'],
    'a rejected review leaves the durable batch unchanged'
  );

  const partiallyReviewed = await adapter.reviewRejoinRecoveryBatch({
    datasetId: dataset.datasetId,
    deviceId: 'rejoin-reviewer-a',
    batchId: batch.batchId,
    decisions: [
      {
        entryId: batch.entries[0].entryId,
        action: 'approve',
        resolution: 'smart-merge',
      },
    ],
  });
  assert.deepEqual(
    {
      status: partiallyReviewed.status,
      entryStatuses: partiallyReviewed.entries.map(entry => entry.status),
      cursor: (await adapter.getDatasetHealth(dataset.datasetId)).currentCursor,
    },
    {
      status: 'partially-reviewed',
      entryStatuses: ['imported', 'pending'],
      cursor: 1,
    },
    'partial approval atomically publishes one Canonical document and advances the Sync cursor'
  );
  assert.equal(
    (
      await adapter.pullChanges({
        datasetId: dataset.datasetId,
        deviceId: 'rejoin-reviewer-b',
        afterCursor: 0,
      })
    ).changes[0]?.documentId,
    firstDocument.documentId,
    'another joined device replays the approved Rejoin recovery document'
  );

  const held = await adapter.reviewRejoinRecoveryBatch({
    datasetId: dataset.datasetId,
    deviceId: 'rejoin-reviewer-b',
    batchId: batch.batchId,
    decisions: [{ entryId: batch.entries[1].entryId, action: 'reject' }],
  });
  assert.deepEqual(
    { status: held.status, entryStatuses: held.entries.map(entry => entry.status) },
    { status: 'completed', entryStatuses: ['imported', 'held'] },
    'a reviewer can hold a suspicious entry without reverting approved work'
  );
  assert.deepEqual(
    (
      await adapter.getSubmittedRejoinRecoveryBatch({
        datasetId: dataset.datasetId,
        deviceId: 'rejoin-recovered-device',
        batchId: batch.batchId,
      })
    ).entries.map(entry => entry.status),
    ['imported', 'held'],
    'the originating device status seam exposes its held entry without privileged review data'
  );
  const reconsidered = await adapter.reconsiderRejectedRejoinEntries({
    datasetId: dataset.datasetId,
    deviceId: 'rejoin-reviewer-a',
    batchId: batch.batchId,
    entryIds: [batch.entries[1].entryId],
  });
  assert.deepEqual(
    { status: reconsidered.status, entryStatuses: reconsidered.entries.map(entry => entry.status) },
    { status: 'partially-reviewed', entryStatuses: ['imported', 'pending'] },
    'held entries remain available for privileged reconsideration'
  );
  assert.deepEqual(
    (
      await adapter.getSubmittedRejoinRecoveryBatch({
        datasetId: dataset.datasetId,
        deviceId: 'rejoin-recovered-device',
        batchId: batch.batchId,
      })
    ).entries.map(entry => entry.status),
    ['imported', 'pending'],
    'the originating device sees when a held entry returns to privileged review'
  );

  await adapter.deprovisionCleanupAuthority({
    datasetId: dataset.datasetId,
    deviceId: 'rejoin-reviewer-a',
  });
  await assert.rejects(
    () =>
      adapter.listRejoinRecoveryBatches({
        datasetId: dataset.datasetId,
        deviceId: 'rejoin-reviewer-a',
      }),
    /cleanup authority/,
    'deprovisioning one reviewer removes only that device authority'
  );
  assert.equal(
    (
      await adapter.listRejoinRecoveryBatches({
        datasetId: dataset.datasetId,
        deviceId: 'rejoin-reviewer-b',
      })
    ).length,
    1,
    'deprovisioning one reviewer preserves another device provisioned by the same credential'
  );

  console.log('Remote sync Rejoin recovery protocol contract passed.');
} finally {
  await vite.close();
}

function recoveryDocument(documentId, timestamp) {
  return {
    documentId,
    documentType: 'match-scouting-entry',
    scopeKey: '2026miket',
    tombstone: false,
    payload: {
      id: documentId,
      scoutName: 'Recovery Scout',
      teamNumber: 3314,
      matchNumber: timestamp / 1_000,
      eventKey: '2026miket',
      matchKey: `qm${timestamp / 1_000}`,
      allianceColor: 'red',
      timestamp,
      gameData: {},
    },
  };
}
