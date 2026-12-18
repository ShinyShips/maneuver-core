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
  const { OfficialSyncProtocol } = await vite.ssrLoadModule(
    '/src/core/sync/officialSyncProtocol.ts'
  );
  const epochRevokedProtocol = new OfficialSyncProtocol(
    {
      async withTransaction(request, decide) {
        const plan = decide({
          device: {
            datasetId: request.datasetId,
            deviceId: request.deviceId,
            displayName: 'Epoch revoked device',
            joinedAt: 0,
            revokedAt: 0,
          },
          cursor: 0,
          existingDocuments: [],
        });
        return plan.result;
      },
    },
    {},
    {},
    {}
  );
  await assert.rejects(
    () =>
      epochRevokedProtocol.pushDocuments({
        datasetId: 'epoch-revocation-contract',
        deviceId: 'epoch-revoked-device',
        documents: [],
      }),
    /revoked/,
    'an epoch-valued revocation timestamp still makes a device Hard-disconnected'
  );
  const adapter = createInMemoryRemoteSyncAdapter();
  const operatorDeviceId = 'membership-contract-operator';
  const dataset = await adapter.createDataset({
    displayName: 'Membership contract dataset',
    operatorDeviceId,
    teamNumber: 3314,
    season: 2026,
  });
  const joinCredential = await adapter.createJoinCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId,
  });

  const detachedCredential = await adapter.createJoinCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId,
  });
  const detachedJoinInput = createJoinInput(dataset, detachedCredential);
  detachedCredential.secret = 'caller-mutated-secret';
  const detachedIdentity = await adapter.joinDataset({
    ...detachedJoinInput,
    deviceId: 'detached-result-writer',
    deviceDisplayName: 'Detached result writer',
  });
  await adapter.joinDataset({
    ...detachedJoinInput,
    deviceId: 'detached-result-reader',
    deviceDisplayName: 'Detached result reader',
  });
  detachedIdentity.revokedAt = 0;
  const detachedPush = await adapter.pushDocuments({
    datasetId: dataset.datasetId,
    deviceId: detachedIdentity.deviceId,
    documents: [
      {
        documentId: 'detached-result-document',
        documentType: 'match-scouting-entry',
        scopeKey: '2026miket',
        tombstone: false,
        payload: matchScoutingPayload('detached-result-document', { comments: 'stored value' }),
      },
    ],
  });
  detachedPush.committed[0].payload.comments = 'caller-mutated value';
  assert.equal(
    (
      await adapter.pullChanges({
        datasetId: dataset.datasetId,
        deviceId: 'detached-result-reader',
        afterCursor: 0,
      })
    ).changes[0]?.document.payload.comments,
    'stored value',
    'in-memory adapter results are detached values like persisted adapter results'
  );

  await assert.rejects(
    () =>
      adapter.joinDataset({
        ...createJoinInput(dataset, {
          ...joinCredential,
          secret: 'wrong-secret',
        }),
        deviceId: 'wrong-secret-device',
        deviceDisplayName: 'Wrong secret device',
      }),
    /secret does not match/,
    'the Dataset join credential secret gates Team dataset admission'
  );

  const expiredCredential = await adapter.createJoinCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId,
    expiresAt: 0,
  });
  await assert.rejects(
    () =>
      adapter.joinDataset({
        ...createJoinInput(dataset, expiredCredential),
        deviceId: 'expired-credential-device',
        deviceDisplayName: 'Expired credential device',
      }),
    /expired/,
    'a Dataset join credential with any past expiry is rejected'
  );

  const joinedBeforeRotation = await adapter.joinDataset({
    ...createJoinInput(dataset, joinCredential),
    deviceId: 'joined-before-rotation',
    deviceDisplayName: 'Joined before rotation',
  });
  const rotatedCredential = await adapter.rotateJoinCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId,
    previousCredentialId: joinCredential.credentialId,
  });
  await assert.rejects(
    () =>
      adapter.joinDataset({
        ...createJoinInput(dataset, joinCredential),
        deviceId: 'old-artifact-after-rotation',
        deviceDisplayName: 'Old artifact after rotation',
      }),
    /revoked/,
    'rotating a Dataset join credential invalidates its reusable join artifacts'
  );
  await adapter.joinDataset({
    ...createJoinInput(dataset, rotatedCredential),
    deviceId: 'joined-after-rotation',
    deviceDisplayName: 'Joined after rotation',
  });

  await assert.rejects(
    () =>
      adapter.resetDatasetForRejoinServerLocal({
        datasetId: dataset.datasetId,
        actorDeviceId: operatorDeviceId,
        actorDisplayName: 'Membership contract operator',
        typedDatasetName: 'Wrong dataset name',
      }),
    /Typed Team dataset name does not match/,
    'the authoritative reset seam rejects a mismatched typed dataset name'
  );
  await adapter.pushDocuments({
    datasetId: dataset.datasetId,
    deviceId: joinedBeforeRotation.deviceId,
    documents: [],
  });
  const globalReset = await adapter.resetDatasetForRejoinServerLocal({
    datasetId: dataset.datasetId,
    actorDeviceId: operatorDeviceId,
    actorDisplayName: 'Membership contract operator',
    typedDatasetName: dataset.displayName,
  });
  assert.ok(
    globalReset.revokedDeviceIds.includes(joinedBeforeRotation.deviceId) &&
      globalReset.revokedJoinCredentialIds.includes(rotatedCredential.credentialId),
    'Global rejoin reset revokes active devices and Dataset join credentials'
  );
  assert.deepEqual(
    {
      eventType: globalReset.event.eventType,
      actorDeviceId: globalReset.event.actorDeviceId,
      actorDisplayName: globalReset.event.actorDisplayName,
      revokedDeviceCount: globalReset.event.revokedDeviceCount,
      revokedJoinCredentialCount: globalReset.event.revokedJoinCredentialCount,
      replacementJoinCredentialId: globalReset.event.replacementJoinCredentialId,
    },
    {
      eventType: 'global-rejoin-reset',
      actorDeviceId: operatorDeviceId,
      actorDisplayName: 'Membership contract operator',
      revokedDeviceCount: globalReset.revokedDeviceIds.length,
      revokedJoinCredentialCount: globalReset.revokedJoinCredentialIds.length,
      replacementJoinCredentialId: globalReset.replacementJoinCredential.credentialId,
    },
    'Global rejoin reset returns an attributed audit event tied to the replacement credential'
  );
  await assert.rejects(
    () =>
      adapter.pullChanges({
        datasetId: dataset.datasetId,
        deviceId: joinedBeforeRotation.deviceId,
        afterCursor: 0,
      }),
    /revoked/,
    'Global rejoin reset makes existing members Hard-disconnected devices'
  );
  await assert.rejects(
    () =>
      adapter.joinDataset({
        ...createJoinInput(dataset, rotatedCredential),
        deviceId: 'old-artifact-after-global-reset',
        deviceDisplayName: 'Old artifact after global reset',
      }),
    /revoked/,
    'Global rejoin reset invalidates the previous reusable join artifact'
  );
  const rejoined = await adapter.joinDataset({
    ...createJoinInput(dataset, globalReset.replacementJoinCredential),
    deviceId: 'rejoined-after-global-reset',
    deviceDisplayName: 'Rejoined after global reset',
  });
  assert.equal(
    rejoined.deviceId,
    'rejoined-after-global-reset',
    'the replacement Dataset join credential restores admission through the normal join flow'
  );

  console.log('Remote sync membership contract passed.');
} finally {
  await vite.close();
}

function createJoinInput(dataset, credential) {
  return {
    datasetId: dataset.datasetId,
    credentialId: credential.credentialId,
    credentialSecret: credential.secret,
  };
}
