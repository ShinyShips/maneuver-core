import assert from 'node:assert/strict';
import {
  createBrowserUtilitiesOperatorService,
  createBrowserUtilitiesRecoveryAgentPort,
} from '@/utilities/browserUtilitiesOperatorService';
import type { RemoteSyncUtilitiesBinding } from '@/remoteSyncComposition';

const calls: Array<{ method: string; input?: unknown }> = [];
const record = (method: string, input?: unknown) => calls.push({ method, input });
const deployment = { adapterId: 'test.backend.v1', descriptor: { deployment: 'target' } };
const dataset = {
  datasetId: 'dataset-3314',
  displayName: 'Mechanical Mustangs 2026',
  teamNumber: 3314,
  season: 2026,
  createdAt: 100,
  createdByDeviceId: 'operator-device',
};
const devices = [
  {
    datasetId: dataset.datasetId,
    deviceId: 'utilities-scout',
    displayName: 'Utilities tablet',
    joinedAt: 200,
  },
  {
    datasetId: dataset.datasetId,
    deviceId: 'other-scout',
    displayName: 'Other tablet',
    joinedAt: 210,
  },
];
let joinCounter = 0;
let cleanupCounter = 0;
let activeJoinId = 'join-initial';
let now = 1_000;
let cleanupArtifactExpiresAt = now + 15 * 60_000;
let cleanupDeprovisionFailuresRemaining = 0;
let cleanupProvisionBarrier: Promise<void> | undefined;
let cleanupProvisionStarted: Promise<void> | undefined;
let markCleanupProvisionStarted: (() => void) | undefined;
let rotateBarrier: Promise<void> | undefined;
let markRotateStarted: (() => void) | undefined;

const scoutClient = {
  async joinDataset() {
    throw new Error('Utilities must not join through operator authority.');
  },
  async pushDocuments() {
    throw new Error('not used');
  },
  async pullChanges() {
    throw new Error('not used');
  },
  async submitRejoinRecoveryBatch() {
    throw new Error('not used');
  },
  async getSubmittedRejoinRecoveryBatch() {
    throw new Error('not used');
  },
  async getDatasetHealth() {
    throw new Error('not used');
  },
  async getJoinedDatasetOverview(input: unknown) {
    record('scout-overview', input);
    return {
      datasetId: dataset.datasetId,
      summary: { documentCount: 4, joinedDeviceCount: 2, currentCursor: 7, createdAt: 100 },
      joinedDevices: devices.map(({ deviceId, displayName }) => ({ deviceId, displayName })),
      cleanupCapableDevices: [],
      recentCleanupEvents: [],
      recentDeviceRevocationEvents: [],
      recentRestoreEvents: [],
      checkedAt: 300,
    };
  },
  async provisionCleanupAuthority(input: unknown) {
    record('provision-cleanup', input);
    markCleanupProvisionStarted?.();
    await cleanupProvisionBarrier;
    return {
      datasetId: dataset.datasetId,
      deviceId: 'utilities-scout',
      credentialId: 'cleanup-1',
      provisionedAt: now,
      expiresAt: cleanupArtifactExpiresAt,
    };
  },
  async deprovisionCleanupAuthority(input: unknown) {
    record('deprovision-cleanup', input);
    if (cleanupDeprovisionFailuresRemaining > 0) {
      cleanupDeprovisionFailuresRemaining -= 1;
      throw new Error('Cleanup deprovision transport failed.');
    }
  },
  async revokeJoinedDevice(input: unknown) {
    record('cleanup-revoke', input);
    return { device: devices[1], event: {} };
  },
  async cleanupCanonicalDocuments(input: unknown) {
    record('cleanup-documents', input);
    return { cleanedDocuments: [], cursor: 8, event: {} };
  },
  async listRejoinRecoveryBatches(input: unknown) {
    record('cleanup-list-rejoin', input);
    return [
      {
        batchId: 'batch-1',
        datasetId: dataset.datasetId,
        revokedDeviceId: 'other-scout',
        submittedByDeviceId: 'utilities-scout',
        submittedAt: 500,
        status: 'pending',
        entries: [
          {
            entryId: 'entry-1',
            status: 'pending',
            document: {
              documentId: 'doc-1',
              documentType: 'scout-profile',
              tombstone: false,
              payload: { score: 3 },
            },
          },
        ],
      },
    ];
  },
  async previewRejoinRecoveryBatch(input: unknown) {
    record('cleanup-preview-rejoin', input);
    const batch = (await this.listRejoinRecoveryBatches(input))[0];
    return {
      batch,
      entries: [
        {
          entry: batch.entries[0],
          previewStatus: 'smart-merge',
          proposedDocument: batch.entries[0].document,
        },
      ],
    };
  },
  async reviewRejoinRecoveryBatch(input: unknown) {
    record('cleanup-review-rejoin', input);
    return (await this.listRejoinRecoveryBatches(input))[0];
  },
  async reconsiderRejectedRejoinEntries(input: unknown) {
    record('cleanup-reconsider-rejoin', input);
    return (await this.listRejoinRecoveryBatches(input))[0];
  },
};

const binding: RemoteSyncUtilitiesBinding = {
  connectionLabel: 'test-project',
  transportLabel: 'Hosted',
  authEmulatorEnabled: false,
  supportedBackendConnection: deployment,
  async getRecoveryDeploymentFingerprint() {
    return 'test-deployment-fingerprint';
  },
  operator: {
    async createDataset(input) {
      record('operator-create-dataset', input);
      return structuredClone(dataset);
    },
    async createJoinCredential(input) {
      record('operator-create-join', input);
      joinCounter += 1;
      activeJoinId = 'join-' + joinCounter;
      return {
        datasetId: dataset.datasetId,
        credentialId: activeJoinId,
        credentialKind: 'join',
        secret: 'join-secret-' + joinCounter,
        createdAt: 110 + joinCounter,
      };
    },
    async createCleanupCredential(input) {
      record('operator-create-cleanup', input);
      cleanupCounter += 1;
      return {
        datasetId: dataset.datasetId,
        credentialId: 'cleanup-' + cleanupCounter,
        credentialKind: 'cleanup',
        secret: 'cleanup-secret-' + cleanupCounter,
        createdAt: 120 + cleanupCounter,
        expiresAt: input.expiresAt,
      };
    },
    async rotateJoinCredential(input) {
      record('operator-rotate-join', input);
      markRotateStarted?.();
      await rotateBarrier;
      activeJoinId = 'join-rotated';
      return {
        datasetId: dataset.datasetId,
        credentialId: activeJoinId,
        credentialKind: 'join',
        secret: 'rotated-secret',
        createdAt: 130,
      };
    },
    async recordDatasetEvent(input) {
      return input;
    },
    async getDatasetHealth(input) {
      record('operator-health', input);
      return {
        datasetId: dataset.datasetId,
        documentCount: 4,
        deviceCount: 2,
        currentCursor: 7,
        queueHealth: { state: 'idle', pendingWrites: 0 },
        checkedAt: 300,
      };
    },
  },
  getCurrentSession: () => ({ uid: 'operator-uid' }),
  observeSession: () => () => undefined,
  async signInWithGoogle() {
    return { uid: 'operator-uid' };
  },
  async signInWithEmailPassword() {
    return { uid: 'operator-uid' };
  },
  async createEmulatorOperator() {
    return { uid: 'operator-uid' };
  },
  async signOut() {},
  async listOwnedDatasets() {
    record('operator-list-owned');
    return [structuredClone(dataset)];
  },
  async getOwnedDataset(input) {
    record('operator-get-owned', input);
    return structuredClone(dataset);
  },
  async listJoinedDevices(input) {
    record('operator-list-devices', input);
    return structuredClone(devices);
  },
  async getOwnerInvite(datasetId) {
    if (!activeJoinId || activeJoinId === 'join-rotated') return null;
    return {
      credential: {
        datasetId,
        credentialKind: 'join',
        credentialId: activeJoinId,
        createdAt: 110 + joinCounter,
        secret: 'join-secret-' + joinCounter,
      },
      recommendedEventKeys: ['2026miket'],
    };
  },
  async listJoinCredentialMetadata(input) {
    record('operator-list-join-metadata', input);
    return activeJoinId ? [{ credentialId: activeJoinId, createdAt: 110 }] : [];
  },
  createScoutClient(input) {
    record('create-scout-client', input);
    return scoutClient as never;
  },
  decodeCleanupProvisioningArtifact(raw) {
    record('decode-cleanup-artifact', raw);
    return {
      ok: true,
      artifact: {
        datasetId: dataset.datasetId,
        datasetName: dataset.displayName,
        cleanupCredentialId: 'cleanup-1',
        cleanupCredentialSecret: 'cleanup-secret-1',
        cleanupCredentialExpiresAt: cleanupArtifactExpiresAt,
        provisionedDeviceId: 'utilities-scout',
        supportedBackend: deployment,
      },
    };
  },
  connectionsMatch(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
  },
  async disconnectScoutSession() {
    record('unexpected-scout-signout');
  },
  serializeJoinArtifact(input) {
    return JSON.stringify({
      kind: 'join',
      datasetId: input.dataset.datasetId,
      credentialId: input.credential.credentialId,
      secret: input.credential.secret,
    });
  },
  serializeOperatorRecoveryArtifact() {
    return '{}';
  },
  serializeCleanupProvisioningArtifact(input) {
    return JSON.stringify({
      kind: 'cleanup',
      datasetId: input.dataset.datasetId,
      cleanupCredentialId: input.credential.credentialId,
      cleanupCredentialSecret: input.credential.secret,
      provisionedDeviceId: input.provisionedDeviceId,
    });
  },
};

const previousDateNow = Date.now;
Date.now = () => now;
const service = createBrowserUtilitiesOperatorService(binding, 'operator-runtime-device');
const created = await service.createDataset({
  displayName: dataset.displayName,
  operatorDeviceId: 'operator-runtime-device',
  teamNumber: 3314,
  season: 2026,
  recommendedEventKeys: ['2026miket'],
});
assert.equal(created.joinArtifact.credentialId, 'join-1');
assert.equal(
  calls.filter(call => call.method === 'operator-create-cleanup').length,
  1,
  'creation persists initial Cleanup credential metadata'
);
const initialCleanupCredentialInput = calls.find(call => call.method === 'operator-create-cleanup')
  ?.input as { expiresAt?: number };
assert.ok(
  initialCleanupCredentialInput.expiresAt !== undefined &&
    initialCleanupCredentialInput.expiresAt > now &&
    initialCleanupCredentialInput.expiresAt <= now + 15 * 60_000,
  'Utilities-issued Cleanup credentials have a finite, short-lived expiry'
);
assert.match(created.joinArtifact.json, /join-secret-1/);

assert.deepEqual(await service.listOwnedDatasets(), [
  {
    datasetId: dataset.datasetId,
    displayName: dataset.displayName,
    teamNumber: 3314,
    season: 2026,
  },
]);
assert.equal((await service.openDataset({ datasetId: dataset.datasetId })).joinedDevices.length, 2);
assert.equal((await service.getDatasetHealth({ datasetId: dataset.datasetId })).currentCursor, 7);
assert.equal(
  (await service.serializeCurrentJoinArtifact({ datasetId: dataset.datasetId }))?.credentialId,
  'join-1'
);

const otherDevice = createBrowserUtilitiesOperatorService(binding, 'another-owner-device');
assert.deepEqual(
  await otherDevice.serializeCurrentJoinArtifact({ datasetId: dataset.datasetId }),
  created.joinArtifact
);
const cleanupArtifact = await service.createCleanupProvisioningArtifact({
  datasetId: dataset.datasetId,
  deviceId: 'utilities-scout',
});
assert.equal(
  cleanupArtifact.credentialId,
  'cleanup-1',
  'first target reuses creation-time Cleanup credential'
);
assert.equal(calls.filter(call => call.method === 'operator-create-cleanup').length, 1);
const cleanupState = await service.provisionCleanupAuthority({
  artifactJson: cleanupArtifact.json,
});
assert.deepEqual(cleanupState, {
  state: 'ready',
  datasetId: dataset.datasetId,
  deviceId: 'utilities-scout',
  deviceDisplayName: 'Utilities tablet',
  expiresAt: cleanupArtifactExpiresAt,
});
assert.doesNotMatch(JSON.stringify(service.getCleanupAuthorityState()), /cleanup-secret/);
assert.equal(
  calls.some(call => call.method === 'joinDataset'),
  false,
  'operator workflow never joins a scout by escalation'
);

await service.cleanupCanonicalDocuments({
  datasetId: dataset.datasetId,
  targets: [{ documentType: 'scout-profile', documentId: 'ada' }],
  reason: 'duplicate',
});
await service.revokeJoinedDevice({ datasetId: dataset.datasetId, deviceId: 'other-scout' });
assert.equal(
  (await service.listRejoinBatches({ datasetId: dataset.datasetId }))[0]?.submittedByDisplayName,
  'Utilities tablet'
);
assert.equal(
  (await service.previewRejoinBatch({ datasetId: dataset.datasetId, batchId: 'batch-1' }))
    .entries[0]?.documentId,
  'doc-1'
);
await service.reviewRejoinEntries({
  datasetId: dataset.datasetId,
  batchId: 'batch-1',
  decisions: [{ entryId: 'entry-1', action: 'hold' }],
});
assert.deepEqual(
  (calls.find(call => call.method === 'cleanup-review-rejoin')?.input as { decisions: unknown[] })
    .decisions,
  [{ entryId: 'entry-1', action: 'reject' }]
);
await service.reviewRejoinEntries({
  datasetId: dataset.datasetId,
  batchId: 'batch-1',
  decisions: [
    { entryId: 'entry-2', action: 'approve', resolution: 'smart-merge' },
    { entryId: 'entry-3', action: 'hold' },
  ],
});
assert.deepEqual(
  (
    calls.filter(call => call.method === 'cleanup-review-rejoin').at(-1)?.input as {
      decisions: unknown[];
    }
  ).decisions,
  [
    { entryId: 'entry-2', action: 'approve', resolution: 'smart-merge' },
    { entryId: 'entry-3', action: 'reject' },
  ],
  'one backend review receives the full selected subset'
);

cleanupDeprovisionFailuresRemaining = 1;
await assert.rejects(
  service.disconnectCleanupAuthority(),
  /deprovision transport failed/i,
  'a transport failure is surfaced instead of silently discarding the Cleanup session handle'
);
assert.equal(
  (service.getCleanupAuthorityState() as { state: string }).state,
  'disconnect-failed',
  'failed deprovisioning remains explicitly retryable'
);
const cleanupCallsBeforeFailedDisconnectUse = calls.filter(
  call => call.method === 'cleanup-documents'
).length;
await assert.rejects(
  service.cleanupCanonicalDocuments({
    datasetId: dataset.datasetId,
    targets: [{ documentType: 'scout-profile', documentId: 'blocked-after-disconnect-failure' }],
    reason: 'must not run',
  }),
  /disconnect/i
);
assert.equal(
  calls.filter(call => call.method === 'cleanup-documents').length,
  cleanupCallsBeforeFailedDisconnectUse
);
await service.disconnectCleanupAuthority();
assert.equal(service.getCleanupAuthorityState().state, 'unprovisioned');
assert.equal(
  calls.filter(call => call.method === 'deprovision-cleanup').length,
  2,
  'a failed disconnect can be retried using the retained handle'
);

await service.provisionCleanupAuthority({ artifactJson: cleanupArtifact.json });
const cleanupCallsBeforeExpiry = calls.filter(call => call.method === 'cleanup-documents').length;
now = cleanupArtifactExpiresAt + 1;
assert.equal(
  service.getCleanupAuthorityState().state,
  'unprovisioned',
  'expired Cleanup authority is unavailable locally'
);
await assert.rejects(
  service.cleanupCanonicalDocuments({
    datasetId: dataset.datasetId,
    targets: [{ documentType: 'scout-profile', documentId: 'blocked-after-expiry' }],
    reason: 'must not run',
  }),
  /Cleanup artifact|Cleanup authority|expired/i
);
assert.equal(
  calls.filter(call => call.method === 'cleanup-documents').length,
  cleanupCallsBeforeExpiry
);

now += 1;
cleanupArtifactExpiresAt = now + 15 * 60_000;
let releaseDeferredProvision!: () => void;
cleanupProvisionStarted = new Promise<void>(resolve => {
  markCleanupProvisionStarted = resolve;
});
cleanupProvisionBarrier = new Promise<void>(resolve => {
  releaseDeferredProvision = resolve;
});
const staleProvision = service.provisionCleanupAuthority({ artifactJson: cleanupArtifact.json });
await cleanupProvisionStarted;
const staleClear = service.clearSensitiveState();
releaseDeferredProvision();
await assert.rejects(staleProvision, /operator session ended/i);
await staleClear;
assert.equal(service.getCleanupAuthorityState().state, 'unprovisioned');
assert.equal(
  calls.filter(call => call.method === 'deprovision-cleanup').length,
  3,
  'a provision that resolves after sensitive-state invalidation is compensatingly deprovisioned'
);
markCleanupProvisionStarted = undefined;
cleanupProvisionStarted = undefined;
cleanupProvisionBarrier = undefined;

let releaseRotate!: () => void;
const rotateStarted = new Promise<void>(resolve => {
  markRotateStarted = resolve;
});
rotateBarrier = new Promise<void>(resolve => {
  releaseRotate = resolve;
});
const staleRotation = service.rotateJoinCredential({ datasetId: dataset.datasetId });
await rotateStarted;
const clearDuringRotation = service.clearSensitiveState();
releaseRotate();
await assert.rejects(staleRotation, /operator session ended/i);
await clearDuringRotation;
assert.equal(
  await service.serializeCurrentJoinArtifact({ datasetId: dataset.datasetId }),
  null,
  'a stale credential response cannot repopulate the join-artifact cache'
);
rotateBarrier = undefined;
markRotateStarted = undefined;

await service.rotateJoinCredential({ datasetId: dataset.datasetId });
assert.deepEqual(calls.find(call => call.method === 'operator-rotate-join')?.input, {
  datasetId: dataset.datasetId,
  operatorDeviceId: 'operator-runtime-device',
  previousCredentialId: 'join-1',
  ownerInvite: {},
});
activeJoinId = '';
const initialMigratedArtifact = await service.rotateJoinCredential({
  datasetId: dataset.datasetId,
});
assert.match(initialMigratedArtifact.credentialId, /^join-/);
assert.equal(
  calls.filter(call => call.method === 'operator-create-join').length,
  2,
  'an absent-target restore with zero join credentials can issue initial access'
);
const deprovisionsBeforeGlobalResetAcknowledgement = calls.filter(
  call => call.method === 'deprovision-cleanup'
).length;
activeJoinId = '';
service.acknowledgeGlobalReset({ datasetId: dataset.datasetId });
assert.equal(await service.serializeCurrentJoinArtifact({ datasetId: dataset.datasetId }), null);
assert.equal(service.getCleanupAuthorityState().state, 'unprovisioned');
assert.equal(
  calls.filter(call => call.method === 'deprovision-cleanup').length,
  deprovisionsBeforeGlobalResetAcknowledgement,
  'global-reset acknowledgement never deprovisions an already-invalid remote capability'
);
await service.clearSensitiveState();
assert.equal(await service.serializeCurrentJoinArtifact({ datasetId: dataset.datasetId }), null);
assert.equal(service.getCleanupAuthorityState().state, 'unprovisioned');
assert.equal(
  calls.some(call => call.method === 'unexpected-scout-signout'),
  false,
  'deprovisioning does not sign out the ordinary scout session'
);

for (const failureStage of ['join', 'cleanup', 'serialize']) {
  const stageCalls = { dataset: 0, join: 0, cleanup: 0, serialize: 0 };
  let failurePending = true;
  const failOnce = (stage: string) => {
    if (failurePending && stage === failureStage) {
      failurePending = false;
      throw new Error('bootstrap stage failed: ' + stage);
    }
  };
  const retryBinding: RemoteSyncUtilitiesBinding = {
    ...binding,
    operator: {
      ...binding.operator,
      async createDataset(input) {
        stageCalls.dataset += 1;
        return binding.operator.createDataset(input);
      },
      async createJoinCredential(input) {
        stageCalls.join += 1;
        failOnce('join');
        return binding.operator.createJoinCredential(input);
      },
      async createCleanupCredential(input) {
        stageCalls.cleanup += 1;
        failOnce('cleanup');
        return binding.operator.createCleanupCredential(input);
      },
    },
    serializeJoinArtifact(input) {
      stageCalls.serialize += 1;
      failOnce('serialize');
      return binding.serializeJoinArtifact(input);
    },
  };
  const retryService = createBrowserUtilitiesOperatorService(retryBinding, 'retry-operator');
  const request = { displayName: 'Retry bootstrap', operatorDeviceId: 'retry-operator' };
  await assert.rejects(retryService.createDataset(request), /bootstrap stage failed/);
  const [firstRetry, concurrentRetry] = await Promise.all([
    retryService.createDataset(request),
    retryService.createDataset(request),
  ]);
  assert.deepEqual(firstRetry, concurrentRetry, 'concurrent retry submissions share one bootstrap');
  assert.deepEqual(
    stageCalls,
    {
      dataset: 1,
      join: failureStage === 'join' ? 2 : 1,
      cleanup: failureStage === 'cleanup' ? 2 : 1,
      serialize: failureStage === 'serialize' ? 2 : 1,
    },
    'retry resumes only the failed stage without duplicating completed remote resources'
  );
  await retryService.clearSensitiveState();
}

{
  let createdDatasets = 0;
  let createdJoinCredentials = 0;
  let releaseStaleCleanup: (() => void) | undefined;
  let markStaleCleanupStarted: (() => void) | undefined;
  const staleCleanupStarted = new Promise<void>(resolve => {
    markStaleCleanupStarted = resolve;
  });
  const staleCleanupBarrier = new Promise<void>(resolve => {
    releaseStaleCleanup = resolve;
  });
  let holdCleanup = true;
  const resetBinding: RemoteSyncUtilitiesBinding = {
    ...binding,
    operator: {
      ...binding.operator,
      async createDataset(input) {
        createdDatasets += 1;
        return binding.operator.createDataset(input);
      },
      async createJoinCredential(input) {
        createdJoinCredentials += 1;
        return binding.operator.createJoinCredential(input);
      },
      async createCleanupCredential(input) {
        const credential = await binding.operator.createCleanupCredential(input);
        if (holdCleanup) {
          holdCleanup = false;
          markStaleCleanupStarted?.();
          await staleCleanupBarrier;
        }
        return credential;
      },
    },
  };
  const resetService = createBrowserUtilitiesOperatorService(resetBinding, 'reset-operator');
  const request = { displayName: dataset.displayName, operatorDeviceId: 'reset-operator' };
  const staleAttempt = resetService.createDataset(request);
  await staleCleanupStarted;
  resetService.acknowledgeGlobalReset({ datasetId: dataset.datasetId });
  const retry = await resetService.createDataset(request);
  releaseStaleCleanup?.();
  await assert.rejects(staleAttempt, /Dataset access was reset/);
  assert.equal(createdDatasets, 1, 'retry after reset retains the already-created dataset');
  assert.equal(createdJoinCredentials, 2, 'reset invalidates a pending bootstrap credential');
  assert.deepEqual(
    await resetService.serializeCurrentJoinArtifact({ datasetId: dataset.datasetId }),
    retry.joinArtifact,
    'a delayed pre-reset stage must not replace the current artifact'
  );
  await resetService.clearSensitiveState();
}

const snapshot = {
  protocolVersion: 1 as const,
  snapshotId: 'snapshot-1',
  snapshotLabel: 'Migration',
  createdAt: 600,
  createdBy: { actorDeviceId: 'agent', actorDisplayName: 'Agent' },
  dataset,
  cursor: 7,
  documents: [],
};
const requests: Array<{
  url: string;
  method: string;
  body?: unknown;
  authorization?: string;
  nonce?: string;
}> = [];
let holdRecoveryHealth = false;
let markRecoveryHealthStarted: (() => void) | undefined;
let releaseRecoveryHealth: (() => void) | undefined;
const previousFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
  const headers = new Headers(init.headers);
  requests.push({
    url,
    method: init.method ?? 'GET',
    body,
    authorization: headers.get('authorization') ?? undefined,
    nonce: headers.get('x-maneuver-recovery-nonce') ?? undefined,
  });
  const route = new URL(url).pathname;
  if (route === '/v1/health') {
    markRecoveryHealthStarted?.();
    if (holdRecoveryHealth) {
      await new Promise<void>(resolve => {
        releaseRecoveryHealth = resolve;
      });
    }
    return Response.json({
      ok: true,
      data: {
        protocolVersion: 2,
        status: 'ready',
        checkedAt: 1,
        deploymentFingerprint: 'test-deployment-fingerprint',
        maxPortableSnapshotBytes: 50 * 1024 * 1024,
      },
    });
  }
  if (route.endsWith('/global-rejoin-reset'))
    return Response.json({
      ok: true,
      data: {
        operation: 'global-rejoin-reset',
        revokedDeviceIds: [],
        revokedJoinCredentialIds: ['join-rotated'],
        replacementJoinCredential: {
          datasetId: dataset.datasetId,
          credentialId: 'join-reset',
          credentialKind: 'join',
          secret: 'reset-secret',
          createdAt: 700,
        },
        event: {
          datasetId: dataset.datasetId,
          eventId: 'global-reset-event',
          eventType: 'global-rejoin-reset',
          actorDeviceId: 'operator-runtime-device',
          actorDisplayName: 'Operator',
          occurredAt: 700,
          revokedDeviceCount: 0,
          revokedJoinCredentialCount: 1,
          replacementJoinCredentialId: 'join-reset',
        },
      },
    });
  if (route.endsWith('/snapshots') && init.method === 'POST')
    return Response.json({ ok: true, data: snapshot });
  if (route.endsWith('/download'))
    return new Response(JSON.stringify(snapshot), {
      status: 200,
      headers: {
        'content-disposition': 'attachment; filename="snapshot-1.json"',
        'content-type': 'application/json',
      },
    });
  if (route.endsWith('/restore')) {
    if (
      (body as { emergencyOverrideToken?: string }).emergencyOverrideToken ===
      'opaque-override-token'
    )
      return Response.json({
        ok: true,
        data: {
          status: 'restored',
          restoredDocuments: [],
          cursor: 7,
          event: {
            datasetId: dataset.datasetId,
            eventId: 'restore-event',
            eventType: 'restore',
            actorDeviceId: 'operator-runtime-device',
            actorDisplayName: 'Operator',
            occurredAt: 800,
            snapshotId: snapshot.snapshotId,
            snapshotLabel: snapshot.snapshotLabel,
            reason: 'Rollback corrupted scouting imports',
          },
        },
      });
    return Response.json({
      ok: true,
      data: {
        status: 'emergency-override-required',
        safetySnapshotError: 'Snapshot directory unavailable.',
        emergencyOverrideToken: 'opaque-override-token',
        emergencyOverrideExpiresAt: now + 60_000,
      },
    });
  }
  throw new Error('Unexpected Recovery route ' + route);
};

try {
  const stalePort = createBrowserUtilitiesRecoveryAgentPort(binding, {
    actorDeviceId: 'operator-runtime-device',
    actorDisplayName: 'Operator',
  });
  holdRecoveryHealth = true;
  const recoveryHealthStarted = new Promise<void>(resolve => {
    markRecoveryHealthStarted = resolve;
  });
  const staleConnect = stalePort.connect({
    endpoint: 'http://127.0.0.1:43114',
    bearerToken: 's'.repeat(40),
    nonce: 'q'.repeat(20),
  });
  await recoveryHealthStarted;
  stalePort.clearSensitiveState();
  holdRecoveryHealth = false;
  releaseRecoveryHealth?.();
  await assert.rejects(staleConnect, /operator session ended/i);
  assert.equal(
    (await stalePort.getStatus({ endpoint: 'http://127.0.0.1:43114' })).state,
    'disconnected',
    'a stale health response cannot resurrect Recovery-agent credentials'
  );
  markRecoveryHealthStarted = undefined;
  releaseRecoveryHealth = undefined;

  const mainRequestsStart = requests.length;
  const port = createBrowserUtilitiesRecoveryAgentPort(binding, {
    actorDeviceId: 'operator-runtime-device',
    actorDisplayName: 'Operator',
  });
  const bearerToken = 'b'.repeat(40);
  const nonce = 'n'.repeat(20);
  const connected = await port.connect({ endpoint: 'http://127.0.0.1:43114', bearerToken, nonce });
  assert.equal(connected.state, 'connected');
  assert.doesNotMatch(JSON.stringify(connected), new RegExp(bearerToken + '|' + nonce));
  assert.equal(
    (
      await port.globalResetAndRotate({
        datasetId: dataset.datasetId,
        datasetName: dataset.displayName,
      })
    ).credentialId,
    'join-reset'
  );
  assert.equal(
    (
      requests.find(request => request.url.endsWith('/global-rejoin-reset'))?.body as {
        typedDatasetName?: string;
      }
    ).typedDatasetName,
    dataset.displayName,
    'global reset repeats the authoritative typed dataset name'
  );
  assert.equal(
    (await port.createSnapshot({ datasetId: dataset.datasetId, label: 'Migration' })).snapshotId,
    'snapshot-1'
  );
  assert.equal(
    (await port.downloadSnapshot({ datasetId: dataset.datasetId, snapshotId: 'snapshot-1' }))
      .fileName,
    'snapshot-1.json'
  );
  const file = new File([JSON.stringify(snapshot)], 'migration.json', { type: 'application/json' });
  const imported = await port.inspectSnapshot({ file });
  const firstRestore = await port.restoreSnapshot({
    datasetId: dataset.datasetId,
    snapshot: imported,
    typedDatasetName: dataset.displayName,
    reason: 'Rollback corrupted scouting imports',
    emergencyOverrideAcknowledged: false,
  });
  assert.deepEqual(firstRestore, {
    status: 'emergency-override-required',
    message: 'Snapshot directory unavailable.',
  });
  assert.doesNotMatch(JSON.stringify(firstRestore), /opaque-override/);
  now += 60_001;
  assert.deepEqual(
    await port.restoreSnapshot({
      datasetId: dataset.datasetId,
      snapshot: imported,
      typedDatasetName: dataset.displayName,
      reason: 'Rollback corrupted scouting imports',
      emergencyOverrideAcknowledged: true,
    }),
    firstRestore,
    'retry after expiry requests a fresh challenge without replaying the expired override'
  );
  assert.equal(requests.filter(request => request.url.endsWith('/restore')).length, 2);
  assert.deepEqual(
    await port.restoreSnapshot({
      datasetId: dataset.datasetId,
      snapshot: imported,
      typedDatasetName: dataset.displayName,
      reason: 'Rollback corrupted scouting imports',
      emergencyOverrideAcknowledged: true,
    }),
    { status: 'restored' }
  );
  const restoreBodies = requests
    .filter(request => request.url.endsWith('/restore'))
    .map(request => request.body as { emergencyOverrideToken?: string });
  assert.equal(restoreBodies[0]?.emergencyOverrideToken, undefined);
  assert.equal(
    (restoreBodies[0] as { reason?: string })?.reason,
    'Rollback corrupted scouting imports',
    'Utilities passes restore attribution to the Recovery agent'
  );
  assert.equal(
    restoreBodies[1]?.emergencyOverrideToken,
    undefined,
    'fresh emergency challenge request does not replay an expired token'
  );
  assert.equal(
    restoreBodies[2]?.emergencyOverrideToken,
    'opaque-override-token',
    'opaque override crosses only the retained Recovery client boundary'
  );
  port.clearSensitiveState();
  assert.equal(
    (await port.getStatus({ endpoint: 'http://127.0.0.1:43114' })).state,
    'disconnected'
  );
  assert.ok(
    requests
      .slice(mainRequestsStart)
      .every(
        request => request.authorization === 'Bearer ' + bearerToken && request.nonce === nonce
      )
  );
} finally {
  globalThis.fetch = previousFetch;
  Date.now = previousDateNow;
}

console.log('Utilities production operator service contract passed.');
