import assert from 'node:assert/strict';
import { matchScoutingPayload } from './remote-sync-document-fixtures.mjs';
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
  const { projectJoinedDatasetOverview } = await vite.ssrLoadModule(
    '/src/core/sync/datasetOverview.ts'
  );
  assert.deepEqual(
    projectJoinedDatasetOverview({
      dataset: {
        datasetId: 'projection-contract',
        displayName: 'Projection contract',
        createdAt: 0,
        createdByDeviceId: 'operator',
      },
      documentCount: 0,
      currentCursor: 0,
      devices: [
        {
          datasetId: 'projection-contract',
          deviceId: 'expired-projection-device',
          displayName: 'Expired projection device',
          joinedAt: 1,
        },
        {
          datasetId: 'projection-contract',
          deviceId: 'revoked-projection-device',
          displayName: 'Revoked projection device',
          joinedAt: 1,
        },
        {
          datasetId: 'projection-contract',
          deviceId: 'epoch-revoked-device',
          displayName: 'Epoch revoked device',
          joinedAt: 0,
          revokedAt: 0,
        },
      ],
      cleanupCapabilities: [
        { deviceId: 'expired-projection-device', expiresAt: 0 },
        { deviceId: 'revoked-projection-device', revokedAt: 0 },
        { deviceId: 'epoch-revoked-device' },
      ],
      changes: [],
      sharedCleanupEvents: [],
      sharedDeviceRevocationEvents: [],
      sharedRestoreEvents: [],
      checkedAt: 1,
    }).cleanupCapableDevices,
    [],
    'epoch-expired or revoked Cleanup capabilities are never projected as current authority'
  );
  const adapter = createInMemoryRemoteSyncAdapter();
  const operatorDeviceId = 'cleanup-contract-operator';
  const dataset = await adapter.createDataset({
    displayName: 'Cleanup protocol contract dataset',
    operatorDeviceId,
  });
  const joinCredential = await adapter.createJoinCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId,
  });
  const joinInput = {
    datasetId: dataset.datasetId,
    credentialId: joinCredential.credentialId,
    credentialSecret: joinCredential.secret,
  };
  await adapter.joinDataset({
    ...joinInput,
    deviceId: 'cleanup-contract-device',
    deviceDisplayName: 'Cleanup contract device',
  });

  const expiredCredential = await adapter.createCleanupCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId,
    expiresAt: 0,
  });
  await assert.rejects(
    () =>
      adapter.provisionCleanupAuthority({
        datasetId: dataset.datasetId,
        deviceId: 'cleanup-contract-device',
        credentialId: expiredCredential.credentialId,
        credentialSecret: expiredCredential.secret,
        credentialExpiresAt: expiredCredential.expiresAt,
      }),
    /expired/,
    'a Cleanup credential with any past expiry cannot grant Cleanup authority'
  );

  const cleanupCredential = await adapter.createCleanupCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId,
  });
  await assert.rejects(
    () =>
      adapter.provisionCleanupAuthority({
        datasetId: dataset.datasetId,
        deviceId: 'cleanup-contract-device',
        credentialId: cleanupCredential.credentialId,
        credentialSecret: 'wrong-secret',
      }),
    /secret does not match/,
    'Cleanup authority requires the Cleanup credential secret'
  );
  await adapter.provisionCleanupAuthority({
    datasetId: dataset.datasetId,
    deviceId: 'cleanup-contract-device',
    credentialId: cleanupCredential.credentialId,
    credentialSecret: cleanupCredential.secret,
  });

  for (const [deviceId, displayName] of [
    ['ordinary-contract-device', 'Ordinary contract device'],
    ['revocation-contract-target', 'Revocation contract target'],
    ['revocation-contract-victim', 'Revocation contract victim'],
  ]) {
    await adapter.joinDataset({ ...joinInput, deviceId, deviceDisplayName: displayName });
  }
  await assert.rejects(
    () =>
      adapter.cleanupCanonicalDocuments({
        datasetId: dataset.datasetId,
        deviceId: 'ordinary-contract-device',
        targets: [],
      }),
    /does not have cleanup authority/,
    'ordinary joined devices cannot perform Canonical cleanup'
  );

  await adapter.pushDocuments({
    datasetId: dataset.datasetId,
    deviceId: 'cleanup-contract-device',
    documents: [
      {
        documentId: 'cleanup-contract-document',
        documentType: 'match-scouting-entry',
        scopeKey: '2026miket',
        tombstone: false,
        payload: matchScoutingPayload('cleanup-contract-document', { comments: 'remove me' }),
      },
    ],
  });
  const cleanup = await adapter.cleanupCanonicalDocuments({
    datasetId: dataset.datasetId,
    deviceId: 'cleanup-contract-device',
    targets: [
      {
        documentType: 'match-scouting-entry',
        documentId: 'cleanup-contract-document',
      },
    ],
    reason: 'Cleanup protocol contract',
  });
  assert.deepEqual(
    {
      cursor: cleanup.cursor,
      tombstone: cleanup.cleanedDocuments[0]?.tombstone,
      payload: cleanup.cleanedDocuments[0]?.payload,
      actorDeviceId: cleanup.event.actorDeviceId,
      actorDisplayName: cleanup.event.actorDisplayName,
    },
    {
      cursor: 2,
      tombstone: true,
      payload: null,
      actorDeviceId: 'cleanup-contract-device',
      actorDisplayName: 'Cleanup contract device',
    },
    'Cleanup policy publishes an attributed tombstone and advances the Sync cursor'
  );

  const targetCleanupCredential = await adapter.createCleanupCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId,
  });
  await adapter.provisionCleanupAuthority({
    datasetId: dataset.datasetId,
    deviceId: 'revocation-contract-target',
    credentialId: targetCleanupCredential.credentialId,
    credentialSecret: targetCleanupCredential.secret,
  });
  const revocation = await adapter.revokeJoinedDevice({
    datasetId: dataset.datasetId,
    actorDeviceId: 'cleanup-contract-device',
    targetDeviceId: 'revocation-contract-target',
  });
  assert.deepEqual(
    {
      eventType: revocation.event.eventType,
      actorDeviceId: revocation.event.actorDeviceId,
      actorDisplayName: revocation.event.actorDisplayName,
      targetDeviceId: revocation.event.targetDeviceId,
      targetDeviceDisplayName: revocation.event.targetDeviceDisplayName,
    },
    {
      eventType: 'device-revocation',
      actorDeviceId: 'cleanup-contract-device',
      actorDisplayName: 'Cleanup contract device',
      targetDeviceId: 'revocation-contract-target',
      targetDeviceDisplayName: 'Revocation contract target',
    },
    'Device revocation publishes a distinct attributed audit event'
  );
  assert.deepEqual(
    (
      await adapter.getJoinedDatasetOverview({
        datasetId: dataset.datasetId,
        deviceId: 'ordinary-contract-device',
      })
    ).recentDeviceRevocationEvents,
    [revocation.event],
    'ordinary joined devices receive the recent high-level Device revocation signal'
  );
  await assert.rejects(
    () =>
      adapter.revokeJoinedDevice({
        datasetId: dataset.datasetId,
        actorDeviceId: 'cleanup-contract-device',
        targetDeviceId: 'revocation-contract-target',
      }),
    /revoked/,
    'an already revoked Device cannot be revoked again or emit a duplicate audit event'
  );
  await assert.rejects(
    () =>
      adapter.revokeJoinedDevice({
        datasetId: dataset.datasetId,
        actorDeviceId: 'revocation-contract-target',
        targetDeviceId: 'revocation-contract-victim',
      }),
    /does not have cleanup authority/,
    'Device revocation removes the target Cleanup authority'
  );

  console.log('Remote sync Cleanup protocol contract passed.');
} finally {
  await vite.close();
}
