import assert from 'node:assert/strict';
import { matchScoutingPayload } from './remote-sync-document-fixtures.mjs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

const allowedOrigin = 'https://utilities.example.test';
const leakedCustomToken = 'CUSTOM_FIREBASE_TOKEN_MUST_STAY_LOCAL';
const deploymentFingerprint = `firebase-recovery-v1:${'a'.repeat(64)}`;
const calls = [];
const snapshotStoreRoot = path.resolve(
  process.cwd(),
  `tmp-server-local-snapshot-store-${process.pid}`
);
assert.equal(
  path.dirname(snapshotStoreRoot),
  path.resolve(process.cwd()),
  'the snapshot-store contract directory must stay inside the repository'
);
await rm(snapshotStoreRoot, { force: true, recursive: true });
const bootstrapSource = await readFile(
  new URL('./start-remote-sync-recovery-agent.mjs', import.meta.url),
  'utf8'
);
assert.match(
  bootstrapSource,
  /createCustomToken\([\s\S]*?\{\s*maneuverServerLocal:\s*true\s*,?\s*\}[\s\S]*?\)/,
  'the Node bootstrap mints only the Server-local Firebase custom claim'
);
assert.match(
  bootstrapSource,
  /signInWithCustomToken\(webAuth, customToken\)/,
  'the Firebase custom token is exchanged inside the Node process'
);
assert.doesNotMatch(
  bootstrapSource,
  /console\.(?:log|error)\([^\n]*customToken/,
  'the Firebase custom token must never be printed for the browser operator'
);
assert.match(
  bootstrapSource,
  /createFirebaseRecoveryDeploymentFingerprint\([\s\S]*?deploymentFingerprint/,
  'the Node launcher binds agent health to its Firebase deployment fingerprint'
);
assert.match(
  bootstrapSource,
  /verifyFirebaseRestoreOwnerUid\(\s*adminAuth,\s*settings\.restoreOwnerUid\s*\)[\s\S]*?restoreOwnerUid:\s*verifiedRestoreOwnerUid/,
  'the Node launcher passes only an Admin-Auth-verified UID into absent-dataset restore'
);
const snapshot = {
  protocolVersion: 1,
  snapshotId: 'snapshot-1',
  snapshotLabel: 'Known good state',
  createdAt: 1_000,
  createdBy: {
    actorDeviceId: 'operator-agent',
    actorDisplayName: 'Operator station',
  },
  dataset: {
    datasetId: 'dataset-1',
    displayName: 'Team 3314 2026',
    createdAt: 100,
    createdByDeviceId: 'operator-agent',
  },
  cursor: 1,
  documents: [
    {
      documentId: 'entry-1',
      documentType: 'match-scouting-entry',
      datasetId: 'dataset-1',
      scopeKey: '2026miket',
      revision: 1,
      updatedAt: 900,
      updatedByDeviceId: 'scout-1',
      tombstone: false,
      payload: matchScoutingPayload('entry-1', { comments: 'portable' }),
    },
  ],
};
const rejoinBatch = {
  batchId: 'batch-1',
  datasetId: 'dataset-1',
  revokedDeviceId: 'device-old',
  submittedByDeviceId: 'device-old',
  submittedAt: 1_100,
  status: 'pending',
  entries: [],
};

const fakeClient = {
  async getDatasetHealth(datasetId) {
    calls.push(['health', datasetId]);
    if (datasetId === 'explode') {
      throw new Error(`Internal credential: ${leakedCustomToken}`);
    }
    return {
      datasetId,
      documentCount: 1,
      deviceCount: 2,
      currentCursor: 3,
      queueHealth: { state: 'idle', pendingWrites: 0 },
      checkedAt: 2_000,
    };
  },
  async cleanupCanonicalDocumentsServerLocal(input) {
    calls.push(['cleanup', structuredClone(input)]);
    return {
      cleanedDocuments: [],
      cursor: 4,
      event: {
        datasetId: input.datasetId,
        eventId: 'cleanup-event',
        eventType: 'cleanup',
        actorDeviceId: input.actorDeviceId,
        actorDisplayName: input.actorDisplayName,
        occurredAt: 2_100,
        targets: structuredClone(input.targets),
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      },
    };
  },
  async revokeJoinedDeviceServerLocal(input) {
    calls.push(['revoke', structuredClone(input)]);
    return {
      device: {
        datasetId: input.datasetId,
        deviceId: input.targetDeviceId,
        displayName: 'Old device',
        joinedAt: 500,
        revokedAt: 2_200,
      },
      event: {
        datasetId: input.datasetId,
        eventId: 'revoke-event',
        eventType: 'device-revocation',
        actorDeviceId: input.actorDeviceId,
        actorDisplayName: input.actorDisplayName,
        occurredAt: 2_200,
        targetDeviceId: input.targetDeviceId,
        targetDeviceDisplayName: 'Old device',
      },
    };
  },
  async resetDatasetForRejoinServerLocal(input) {
    calls.push(['reset', structuredClone(input)]);
    return {
      operation: 'global-rejoin-reset',
      revokedDeviceIds: ['device-old'],
      revokedJoinCredentialIds: ['credential-old'],
      replacementJoinCredential: {
        datasetId: input.datasetId,
        credentialId: 'credential-new',
        credentialKind: 'join',
        secret: 'join-secret',
        createdAt: 2_300,
      },
      event: {
        datasetId: input.datasetId,
        eventId: 'reset-event',
        eventType: 'global-rejoin-reset',
        actorDeviceId: input.actorDeviceId,
        actorDisplayName: input.actorDisplayName,
        occurredAt: 2_300,
        revokedDeviceCount: 1,
        revokedJoinCredentialCount: 1,
        replacementJoinCredentialId: 'credential-new',
      },
    };
  },
  async listRejoinRecoveryBatchesServerLocal(input) {
    calls.push(['list-rejoin', structuredClone(input)]);
    return [structuredClone(rejoinBatch)];
  },
  async previewRejoinRecoveryBatchServerLocal(input) {
    calls.push(['preview-rejoin', structuredClone(input)]);
    return { batch: { ...structuredClone(rejoinBatch), batchId: input.batchId }, entries: [] };
  },
  async reviewRejoinRecoveryBatchServerLocal(input) {
    calls.push(['review-rejoin', structuredClone(input)]);
    return { ...structuredClone(rejoinBatch), batchId: input.batchId, status: 'completed' };
  },
  async reconsiderRejectedRejoinEntriesServerLocal(input) {
    calls.push(['reconsider-rejoin', structuredClone(input)]);
    return { ...structuredClone(rejoinBatch), batchId: input.batchId };
  },
  async createPortableDatasetSnapshotServerLocal(input) {
    calls.push(['create-snapshot', structuredClone(input)]);
    return {
      ...structuredClone(snapshot),
      createdBy: actorIdentity(input),
    };
  },
  async listPortableDatasetSnapshotsServerLocal(datasetId) {
    calls.push(['list-snapshots', datasetId]);
    return [
      {
        snapshotId: snapshot.snapshotId,
        snapshotLabel: snapshot.snapshotLabel,
        createdAt: snapshot.createdAt,
        createdBy: structuredClone(snapshot.createdBy),
        datasetId: snapshot.dataset.datasetId,
        datasetDisplayName: snapshot.dataset.displayName,
        cursor: snapshot.cursor,
        documentCount: snapshot.documents.length,
      },
    ];
  },
  async getPortableDatasetSnapshotServerLocal(datasetId, snapshotId) {
    calls.push(['get-snapshot', datasetId, snapshotId]);
    return structuredClone(snapshot);
  },
  async restorePortableDatasetSnapshotServerLocal(input) {
    calls.push(['restore', structuredClone(input)]);
    if (!input.warningAccepted) {
      return { status: 'confirmation-required', requiredDatasetName: 'Team 3314 2026' };
    }
    if (input.reason === 'safety snapshot fails') {
      return {
        status: 'emergency-override-required',
        safetySnapshotError: 'snapshot storage unavailable',
        emergencyOverrideToken: 'expected-domain-emergency-token',
        emergencyOverrideExpiresAt: 302_400,
      };
    }
    return {
      status: 'restored',
      restoredDocuments: snapshot.documents,
      cursor: 5,
      event: {
        datasetId: input.datasetId,
        eventId: 'restore-event',
        eventType: 'restore',
        actorDeviceId: input.actorDeviceId,
        actorDisplayName: input.actorDisplayName,
        occurredAt: 2_400,
        snapshotId: input.snapshot.snapshotId,
        snapshotLabel: input.snapshot.snapshotLabel,
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      },
      safetySnapshot: snapshot,
    };
  },
};

const vite = await createServer({
  appType: 'custom',
  configFile: false,
  logLevel: 'error',
  root: process.cwd(),
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true },
});

let agent;
try {
  const { startServerLocalRecoveryAgent } = await vite.ssrLoadModule(
    '/src/core/sync/serverLocalRecoveryAgent.ts'
  );
  const { createRecoveryAgentClient } = await vite.ssrLoadModule(
    '/src/core/sync/recoveryAgentClient.ts'
  );
  const { createFileServerLocalSnapshotStore } = await vite.ssrLoadModule(
    '/src/core/sync/firebase/fileServerLocalSnapshotStore.ts'
  );
  const { createFirebaseRecoveryDeploymentFingerprint } = await vite.ssrLoadModule(
    '/src/core/sync/firebase/firebaseRecoveryDeploymentFingerprint.ts'
  );
  const { verifyFirebaseRestoreOwnerUid } = await vite.ssrLoadModule(
    '/src/core/sync/firebase/firebaseRestoreOwnerVerification.ts'
  );

  let optionalOwnerLookupCount = 0;
  assert.equal(
    await verifyFirebaseRestoreOwnerUid(
      {
        async getUser() {
          optionalOwnerLookupCount += 1;
          throw new Error('Optional owner lookup must not run.');
        },
      },
      undefined
    ),
    undefined
  );
  assert.equal(optionalOwnerLookupCount, 0);

  const validRestoreOwnerUid = 'valid-restore-owner';
  assert.equal(
    await verifyFirebaseRestoreOwnerUid(
      {
        async getUser(uid) {
          return {
            uid,
            disabled: false,
            providerData: [{ providerId: 'password' }],
          };
        },
      },
      validRestoreOwnerUid
    ),
    validRestoreOwnerUid,
    'an enabled Firebase user with a stable sign-in provider is accepted'
  );

  const missingRestoreOwnerUid = 'missing-restore-owner';
  await assert.rejects(
    () =>
      verifyFirebaseRestoreOwnerUid(
        {
          async getUser() {
            throw Object.assign(new Error('operator@example.test'), {
              code: 'auth/user-not-found',
            });
          },
        },
        missingRestoreOwnerUid
      ),
    error =>
      error?.message === 'Configured Firebase restore owner does not exist.' &&
      !error.message.includes(missingRestoreOwnerUid) &&
      !error.message.includes('operator@example.test'),
    'a missing restore owner is rejected without reflecting UID or email PII'
  );

  const disabledRestoreOwnerUid = 'disabled-restore-owner';
  await assert.rejects(
    () =>
      verifyFirebaseRestoreOwnerUid(
        {
          async getUser(uid) {
            return {
              uid,
              disabled: true,
              email: 'disabled@example.test',
              providerData: [{ providerId: 'password' }],
            };
          },
        },
        disabledRestoreOwnerUid
      ),
    error =>
      error?.message === 'Configured Firebase restore owner is disabled.' &&
      !error.message.includes(disabledRestoreOwnerUid) &&
      !error.message.includes('disabled@example.test'),
    'a disabled restore owner is rejected without reflecting UID or email PII'
  );

  const anonymousRestoreOwnerUid = 'anonymous-restore-owner';
  await assert.rejects(
    () =>
      verifyFirebaseRestoreOwnerUid(
        {
          async getUser(uid) {
            return { uid, disabled: false, providerData: [] };
          },
        },
        anonymousRestoreOwnerUid
      ),
    error =>
      error?.message ===
        'Configured Firebase restore owner must have a stable non-anonymous sign-in identity.' &&
      !error.message.includes(anonymousRestoreOwnerUid),
    'an anonymous/providerless Firebase user cannot own a restored dataset'
  );

  const hostedFingerprint = await createFirebaseRecoveryDeploymentFingerprint({
    firebase: { projectId: 'maneuver-contract', appId: 'browser-app' },
  });
  assert.equal(
    hostedFingerprint,
    await createFirebaseRecoveryDeploymentFingerprint({
      firebase: { projectId: 'maneuver-contract', appId: 'agent-app' },
    }),
    'local Firebase app metadata does not split one hosted deployment identity'
  );
  assert.notEqual(
    hostedFingerprint,
    await createFirebaseRecoveryDeploymentFingerprint({
      firebase: { projectId: 'maneuver-contract' },
      firestoreEmulator: { host: '127.0.0.1', port: 8080 },
    }),
    'hosted and emulated Firebase deployments have different fingerprints'
  );

  const firstSnapshotStore = createFileServerLocalSnapshotStore(snapshotStoreRoot);
  const snapshotArchivePublication = {
    snapshot,
    event: {
      datasetId: 'dataset-1',
      eventId: 'backup-event-1',
      eventType: 'backup',
      actorDeviceId: snapshot.createdBy.actorDeviceId,
      actorDisplayName: snapshot.createdBy.actorDisplayName,
      occurredAt: snapshot.createdAt,
      snapshotId: snapshot.snapshotId,
      snapshotLabel: snapshot.snapshotLabel,
    },
  };
  const snapshotArchiveReceipt = await firstSnapshotStore.stage(snapshotArchivePublication);
  assert.deepEqual(
    await firstSnapshotStore.list('dataset-1'),
    [],
    'a staged snapshot is hidden until its durable Backup event is acknowledged'
  );
  const restartedSnapshotStore = createFileServerLocalSnapshotStore(snapshotStoreRoot);
  assert.deepEqual(
    await restartedSnapshotStore.listPending('dataset-1'),
    [snapshotArchivePublication],
    'a pending snapshot/event outbox survives Recovery-agent restart'
  );
  await restartedSnapshotStore.complete(snapshotArchiveReceipt);
  assert.deepEqual(await restartedSnapshotStore.list('dataset-1'), [
    {
      snapshotId: snapshot.snapshotId,
      snapshotLabel: snapshot.snapshotLabel,
      createdAt: snapshot.createdAt,
      createdBy: snapshot.createdBy,
      datasetId: snapshot.dataset.datasetId,
      datasetDisplayName: snapshot.dataset.displayName,
      cursor: snapshot.cursor,
      documentCount: snapshot.documents.length,
    },
  ]);
  assert.deepEqual(await restartedSnapshotStore.get('dataset-1', 'snapshot-1'), snapshot);
  const snapshotDatasetDirectory = path.join(
    snapshotStoreRoot,
    Buffer.from('dataset-1', 'utf8').toString('base64url')
  );
  await mkdir(snapshotDatasetDirectory, { recursive: true });
  await writeFile(
    path.join(snapshotDatasetDirectory, 'corrupt.archive.json'),
    '{not valid json',
    'utf8'
  );
  assert.equal(
    (await restartedSnapshotStore.list('dataset-1')).length,
    1,
    'one corrupt archive manifest cannot hide unrelated valid recovery points'
  );

  const secondPublication = {
    snapshot: { ...snapshot, snapshotId: 'snapshot-integrity', snapshotLabel: 'Integrity test' },
    event: { ...snapshotArchivePublication.event, eventId: 'backup-integrity',
      snapshotId: 'snapshot-integrity', snapshotLabel: 'Integrity test' },
  };
  const secondReceipt = await restartedSnapshotStore.stage(secondPublication);
  const secondSnapshotPath = path.join(snapshotDatasetDirectory,
    Buffer.from('snapshot-integrity', 'utf8').toString('base64url') + '.snapshot.json');
  const originalSnapshotJson = await readFile(secondSnapshotPath, 'utf8');
  await writeFile(secondSnapshotPath, '{bad json', 'utf8');
  await assert.rejects(restartedSnapshotStore.complete(secondReceipt), /content mismatch/,
    'corruption between stage and completion cannot create a completed recovery point');
  await writeFile(secondSnapshotPath, originalSnapshotJson, 'utf8');
  await restartedSnapshotStore.complete(secondReceipt);
  for (const altered of ['{bad json', JSON.stringify({ ...secondPublication.snapshot, cursor: snapshot.cursor + 1 })]) {
    await writeFile(secondSnapshotPath, altered, 'utf8');
    const reopened = createFileServerLocalSnapshotStore(snapshotStoreRoot);
    assert.deepEqual((await reopened.list('dataset-1')).map(item => item.snapshotId), ['snapshot-1'],
      'corrupt or same-ID substituted content is not advertised as a valid recovery point');
    await assert.rejects(reopened.get('dataset-1', 'snapshot-integrity'), /content mismatch/);
    assert.deepEqual(await reopened.get('dataset-1', 'snapshot-1'), snapshot,
      'unrelated completed recovery points remain downloadable');
  }
  await writeFile(secondSnapshotPath, originalSnapshotJson, 'utf8');

  const racePublication = {
    snapshot: { ...snapshot, snapshotId: 'snapshot-stage-race', snapshotLabel: 'Concurrent stage' },
    event: { ...snapshotArchivePublication.event, eventId: 'backup-stage-race',
      snapshotId: 'snapshot-stage-race', snapshotLabel: 'Concurrent stage' },
  };
  const conflictingPublication = {
    snapshot: { ...racePublication.snapshot, cursor: snapshot.cursor + 1 },
    event: { ...racePublication.event, eventId: 'backup-stage-race-conflict' },
  };
  const raceResults = await Promise.allSettled([
    firstSnapshotStore.stage(racePublication),
    restartedSnapshotStore.stage(conflictingPublication),
  ]);
  assert.equal(raceResults.filter(result => result.status === 'fulfilled').length, 1,
    'concurrent conflicting publications cannot overwrite the same archive identity');
  const winningIndex = raceResults.findIndex(result => result.status === 'fulfilled');
  const winningReceipt = raceResults[winningIndex].value;
  await restartedSnapshotStore.complete(winningReceipt);
  const winningPublication = winningIndex === 0 ? racePublication : conflictingPublication;
  assert.deepEqual(await firstSnapshotStore.get('dataset-1', 'snapshot-stage-race'), winningPublication.snapshot);
  assert.deepEqual(await Promise.all([
    firstSnapshotStore.stage(winningPublication), restartedSnapshotStore.stage(winningPublication),
  ]), [winningReceipt, winningReceipt], 'concurrent identical retries remain idempotent');

  agent = await startServerLocalRecoveryAgent({
    client: fakeClient,
    allowedOrigin,
    deploymentFingerprint,
    port: 0,
    maxJsonBodyBytes: 64 * 1_024,
    now: () => 1_234,
  });
  assert.equal(agent.address, '127.0.0.1');
  assert.match(agent.endpoint, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(agent.bearerToken.length >= 32);
  assert.ok(agent.nonce.length >= 16);
  assert.notEqual(agent.bearerToken, agent.nonce);

  const missingBearer = await fetch(`${agent.endpoint}/v1/health`, {
    headers: { Origin: allowedOrigin },
  });
  assert.equal(missingBearer.status, 401, 'every actual route requires the random bearer token');

  const wrongOrigin = await fetch(`${agent.endpoint}/v1/health`, {
    headers: authenticatedHeaders('https://lookalike.utilities.example.test'),
  });
  assert.equal(wrongOrigin.status, 403, 'Origin matching is exact, not suffix or host based');
  assert.equal(wrongOrigin.headers.get('access-control-allow-origin'), null);

  const wrongNonceHeaders = authenticatedHeaders(allowedOrigin);
  wrongNonceHeaders.set('x-maneuver-recovery-nonce', 'x'.repeat(agent.nonce.length));
  const wrongNonce = await fetch(`${agent.endpoint}/v1/health`, {
    headers: wrongNonceHeaders,
  });
  assert.equal(wrongNonce.status, 403, 'the bearer token does not substitute for the nonce');

  const wrongVersionHeaders = authenticatedHeaders(allowedOrigin);
  wrongVersionHeaders.set('x-maneuver-recovery-protocol-version', '1');
  const wrongVersion = await fetch(`${agent.endpoint}/v1/health`, {
    headers: wrongVersionHeaders,
  });
  assert.equal(wrongVersion.status, 426, 'every actual route is pinned to protocol v2');

  const preflight = await fetch(`${agent.endpoint}/v1/health`, {
    method: 'OPTIONS',
    headers: { Origin: allowedOrigin },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), allowedOrigin);

  const client = createRecoveryAgentClient({
    endpoint: agent.endpoint,
    bearerToken: agent.bearerToken,
    nonce: agent.nonce,
    expectedDeploymentFingerprint: deploymentFingerprint,
    fetchImplementation: browserOriginFetch,
  });

  const agentHealth = await client.getAgentHealth();
  assert.deepEqual(agentHealth, {
    protocolVersion: 2,
    status: 'ready',
    checkedAt: 1_234,
    deploymentFingerprint,
    maxPortableSnapshotBytes: 50 * 1024 * 1024,
  });

  const incompatibleClient = createRecoveryAgentClient({
    endpoint: agent.endpoint,
    bearerToken: agent.bearerToken,
    nonce: agent.nonce,
    expectedDeploymentFingerprint: deploymentFingerprint,
    fetchImplementation: async () =>
      Response.json({
        ok: true,
        data: {
          protocolVersion: 1,
          status: 'ready',
          checkedAt: 1_234,
          deploymentFingerprint,
          maxPortableSnapshotBytes: 50 * 1024 * 1024,
        },
      }),
  });
  await assert.rejects(
    () => incompatibleClient.getAgentHealth(),
    error => error?.code === 'unsupported_protocol_version',
    'the client rejects a successfully decoded but incompatible protocol version'
  );

  const wrongDeploymentClient = createRecoveryAgentClient({
    endpoint: agent.endpoint,
    bearerToken: agent.bearerToken,
    nonce: agent.nonce,
    expectedDeploymentFingerprint: `firebase-recovery-v1:${'b'.repeat(64)}`,
    fetchImplementation: browserOriginFetch,
  });
  await assert.rejects(
    () => wrongDeploymentClient.getAgentHealth(),
    error => error?.code === 'deployment_mismatch',
    'the browser cannot bind a Recovery agent targeting another Firebase deployment'
  );

  const malformedResponseClient = createRecoveryAgentClient({
    endpoint: agent.endpoint,
    bearerToken: agent.bearerToken,
    nonce: agent.nonce,
    expectedDeploymentFingerprint: deploymentFingerprint,
    fetchImplementation: async input => {
      if (String(input).endsWith('/v1/health')) {
        return Response.json({ ok: true, data: agentHealth });
      }
      return Response.json({
        ok: true,
        data: {
          datasetId: 'dataset-1',
          documentCount: 1,
          deviceCount: 2,
          currentCursor: 3,
          queueHealth: { state: 'idle', pendingWrites: 0 },
          checkedAt: 2_000,
          unexpectedAuthority: true,
        },
      });
    },
  });
  await assert.rejects(
    () => malformedResponseClient.getDatasetHealth('dataset-1'),
    error => error?.code === 'invalid_response',
    'strict route decoders reject unknown response fields after automatic negotiation'
  );

  const malformedFailureClient = createRecoveryAgentClient({
    endpoint: agent.endpoint,
    bearerToken: agent.bearerToken,
    nonce: agent.nonce,
    expectedDeploymentFingerprint: deploymentFingerprint,
    fetchImplementation: async input =>
      String(input).endsWith('/v1/health')
        ? Response.json({ ok: true, data: agentHealth })
        : Response.json(
            {
              ok: false,
              error: { code: 'untrusted_error_code', message: 'untrusted error' },
              unexpectedAuthority: true,
            },
            { status: 409 }
          ),
  });
  await assert.rejects(
    () => malformedFailureClient.getDatasetHealth('dataset-1'),
    error =>
      error?.code === 'request_failed' && error?.message === 'Recovery agent request failed.',
    'malformed failure envelopes cannot inject an error code or message across the client seam'
  );

  const malformedDownloadClient = createRecoveryAgentClient({
    endpoint: agent.endpoint,
    bearerToken: agent.bearerToken,
    nonce: agent.nonce,
    expectedDeploymentFingerprint: deploymentFingerprint,
    fetchImplementation: async input =>
      String(input).endsWith('/v1/health')
        ? Response.json({ ok: true, data: agentHealth })
        : new Response('not a portable snapshot', {
            status: 200,
            headers: { 'Content-Type': 'text/plain' },
          }),
  });
  await assert.rejects(
    () => malformedDownloadClient.downloadPortableDatasetSnapshot('dataset-1', 'snapshot-1'),
    error => error?.code === 'invalid_response',
    'download responses are content-typed and decoded before they cross the client seam'
  );
  const health = await client.getDatasetHealth('dataset-1');
  assert.equal(health.currentCursor, 3);

  const spoofedActor = {
    actorDeviceId: 'spoofed-browser-actor',
    actorDisplayName: 'Spoofed operator identity',
  };
  const cleanupCallCountBeforeSpoof = calls.filter(([kind]) => kind === 'cleanup').length;
  const spoofedRawCleanup = await fetch(`${agent.endpoint}/v1/datasets/dataset-1/cleanup`, {
    method: 'POST',
    headers: authenticatedHeaders(allowedOrigin, true),
    body: JSON.stringify({
      ...spoofedActor,
      targets: [{ documentType: 'match-scouting-entry', documentId: 'entry-spoofed' }],
      reason: 'spoof durable attribution',
    }),
  });
  assert.equal(spoofedRawCleanup.status, 400);
  assert.equal(
    calls.filter(([kind]) => kind === 'cleanup').length,
    cleanupCallCountBeforeSpoof,
    'raw HTTP callers cannot submit an audit actor to a privileged capability'
  );

  const cleanupResult = await client.cleanupCanonicalDocumentsServerLocal({
    datasetId: 'dataset-1',
    ...spoofedActor,
    targets: [{ documentType: 'match-scouting-entry', documentId: 'entry-1' }],
    reason: 'duplicate',
  });
  const revocationResult = await client.revokeJoinedDeviceServerLocal({
    datasetId: 'dataset-1',
    ...spoofedActor,
    targetDeviceId: 'device-old',
  });
  const resetResult = await client.resetDatasetForRejoinServerLocal({
    datasetId: 'dataset-1',
    ...spoofedActor,
    typedDatasetName: 'Team 3314 2026',
  });
  await client.listRejoinRecoveryBatchesServerLocal({
    datasetId: 'dataset-1',
    ...spoofedActor,
  });
  await client.previewRejoinRecoveryBatchServerLocal({
    datasetId: 'dataset-1',
    batchId: 'batch-1',
    ...spoofedActor,
  });
  await client.reviewRejoinRecoveryBatchServerLocal({
    datasetId: 'dataset-1',
    batchId: 'batch-1',
    ...spoofedActor,
    decisions: [{ entryId: 'entry-1', action: 'approve', resolution: 'smart-merge' }],
  });
  await client.reconsiderRejectedRejoinEntriesServerLocal({
    datasetId: 'dataset-1',
    batchId: 'batch-1',
    ...spoofedActor,
    entryIds: ['entry-2'],
  });
  const createdSnapshot = await client.createPortableDatasetSnapshotServerLocal({
    datasetId: 'dataset-1',
    ...spoofedActor,
    snapshotLabel: 'Known good state',
  });
  assert.deepEqual(await client.listPortableDatasetSnapshotsServerLocal('dataset-1'), [
    {
      snapshotId: 'snapshot-1',
      snapshotLabel: 'Known good state',
      createdAt: 1_000,
      createdBy: snapshot.createdBy,
      datasetId: 'dataset-1',
      datasetDisplayName: 'Team 3314 2026',
      cursor: 1,
      documentCount: 1,
    },
  ]);
  assert.deepEqual(
    await client.getPortableDatasetSnapshotServerLocal('dataset-1', 'snapshot-1'),
    snapshot
  );
  const download = await client.downloadPortableDatasetSnapshot('dataset-1', 'snapshot-1');
  assert.equal(download.fileName, 'maneuver-dataset-1-snapshot-1.json');
  assert.deepEqual(JSON.parse(await download.blob.text()), snapshot);

  const confirmation = await client.restorePortableDatasetSnapshotServerLocal({
    datasetId: 'dataset-1',
    ...spoofedActor,
    snapshot,
    warningAccepted: false,
    typedDatasetName: '',
  });
  assert.deepEqual(confirmation, {
    status: 'confirmation-required',
    requiredDatasetName: 'Team 3314 2026',
  });
  const emergency = await client.restorePortableDatasetSnapshotServerLocal({
    datasetId: 'dataset-1',
    ...spoofedActor,
    snapshot,
    warningAccepted: true,
    typedDatasetName: 'Team 3314 2026',
    reason: 'safety snapshot fails',
  });
  assert.equal(emergency.status, 'emergency-override-required');
  assert.equal(emergency.emergencyOverrideToken, 'expected-domain-emergency-token');
  assert.equal(emergency.emergencyOverrideExpiresAt, 302_400);
  const restored = await client.restorePortableDatasetSnapshotServerLocal({
    datasetId: 'dataset-1',
    ...spoofedActor,
    snapshot,
    warningAccepted: true,
    typedDatasetName: 'Team 3314 2026',
    emergencyOverrideToken: emergency.emergencyOverrideToken,
  });
  assert.equal(restored.status, 'restored');

  const recoveryPrincipal = actorIdentity(calls.find(([kind]) => kind === 'cleanup')?.[1]);
  assert.match(recoveryPrincipal.actorDeviceId, /^recovery-agent-[a-f0-9]{64}$/);
  assert.equal(recoveryPrincipal.actorDisplayName, 'Maneuver Recovery agent');
  assert.notDeepEqual(
    recoveryPrincipal,
    spoofedActor,
    'the authenticated agent session, not browser input, chooses the audit actor'
  );

  assert.deepEqual(calls.find(([kind]) => kind === 'cleanup')?.[1], {
    datasetId: 'dataset-1',
    ...recoveryPrincipal,
    targets: [{ documentType: 'match-scouting-entry', documentId: 'entry-1' }],
    reason: 'duplicate',
  });
  assert.deepEqual(calls.find(([kind]) => kind === 'revoke')?.[1], {
    datasetId: 'dataset-1',
    ...recoveryPrincipal,
    targetDeviceId: 'device-old',
  });
  assert.deepEqual(calls.find(([kind]) => kind === 'reset')?.[1], {
    datasetId: 'dataset-1',
    ...recoveryPrincipal,
    typedDatasetName: 'Team 3314 2026',
  });
  const attributedCallKinds = new Set([
    'cleanup',
    'revoke',
    'reset',
    'list-rejoin',
    'preview-rejoin',
    'review-rejoin',
    'reconsider-rejoin',
    'create-snapshot',
    'restore',
  ]);
  const attributedCalls = calls.filter(([kind]) => attributedCallKinds.has(kind));
  assert.ok(attributedCalls.some(([kind]) => kind === 'review-rejoin'));
  assert.ok(attributedCalls.some(([kind]) => kind === 'reconsider-rejoin'));
  for (const [kind, input] of attributedCalls) {
    assert.deepEqual(
      actorIdentity(input),
      recoveryPrincipal,
      `${kind} receives the immutable authenticated Recovery-agent principal`
    );
  }
  assert.deepEqual(actorIdentity(cleanupResult.event), recoveryPrincipal);
  assert.deepEqual(actorIdentity(revocationResult.event), recoveryPrincipal);
  assert.deepEqual(actorIdentity(resetResult.event), recoveryPrincipal);
  assert.deepEqual(createdSnapshot.createdBy, recoveryPrincipal);
  assert.equal(restored.status, 'restored');
  assert.deepEqual(actorIdentity(restored.event), recoveryPrincipal);

  const cleanupCallCount = calls.filter(([kind]) => kind === 'cleanup').length;
  const oversized = await fetch(`${agent.endpoint}/v1/datasets/dataset-1/cleanup`, {
    method: 'POST',
    headers: authenticatedHeaders(allowedOrigin, true),
    body: JSON.stringify({ padding: 'x'.repeat(70 * 1_024) }),
  });
  assert.equal(oversized.status, 413);
  assert.equal(
    calls.filter(([kind]) => kind === 'cleanup').length,
    cleanupCallCount,
    'oversized JSON is rejected before a recovery capability is invoked'
  );
  const tooManyCleanupTargets = await fetch(`${agent.endpoint}/v1/datasets/dataset-1/cleanup`, {
    method: 'POST',
    headers: authenticatedHeaders(allowedOrigin, true),
    body: JSON.stringify({
      targets: Array.from({ length: 201 }, (_, index) => ({
        documentType: 'match-scouting-entry',
        documentId: `entry-${index}`,
      })),
    }),
  });
  assert.equal(tooManyCleanupTargets.status, 400);
  assert.equal(
    calls.filter(([kind]) => kind === 'cleanup').length,
    cleanupCallCount,
    'the agent rejects a destructive write that exceeds the protocol request budget'
  );

  await assert.rejects(
    () => client.getDatasetHealth('explode'),
    error =>
      error instanceof Error &&
      error.message === 'Recovery operation failed.' &&
      !error.message.includes(leakedCustomToken),
    'internal Firebase or credential errors are not reflected to the browser'
  );

  const healthResponse = await authorizedFetch('/v1/health');
  const healthPayload = await healthResponse.text();
  for (const secret of [agent.bearerToken, agent.nonce, leakedCustomToken]) {
    assert.doesNotMatch(
      healthPayload,
      new RegExp(escapeRegExp(secret)),
      'agent and Firebase authentication material is never returned by HTTP routes'
    );
  }

  assert.throws(
    () =>
      createRecoveryAgentClient({
        endpoint: 'https://recovery.example.test',
        bearerToken: agent.bearerToken,
        nonce: agent.nonce,
        expectedDeploymentFingerprint: deploymentFingerprint,
      }),
    /127\.0\.0\.1/,
    'the browser client refuses to send Recovery-agent secrets to a non-loopback endpoint'
  );

  console.log('Server-local Recovery agent contract passed.');

  function authenticatedHeaders(origin, json = false) {
    const headers = new Headers({
      Origin: origin,
      Authorization: `Bearer ${agent.bearerToken}`,
      'x-maneuver-recovery-nonce': agent.nonce,
      'x-maneuver-recovery-protocol-version': '2',
    });
    if (json) headers.set('Content-Type', 'application/json');
    return headers;
  }

  function browserOriginFetch(input, init = {}) {
    const headers = new Headers(init.headers);
    headers.set('Origin', allowedOrigin);
    return fetch(input, { ...init, headers });
  }

  function authorizedFetch(path) {
    return fetch(`${agent.endpoint}${path}`, {
      headers: authenticatedHeaders(allowedOrigin),
    });
  }
} finally {
  await agent?.close();
  await vite.close();
  await rm(snapshotStoreRoot, { force: true, recursive: true });
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function actorIdentity(value) {
  return {
    actorDeviceId: value?.actorDeviceId,
    actorDisplayName: value?.actorDisplayName,
  };
}
