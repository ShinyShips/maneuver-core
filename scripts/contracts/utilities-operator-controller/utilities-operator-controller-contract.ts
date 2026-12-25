import assert from 'node:assert/strict';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, StrictMode } from 'react';
import {
  useUtilitiesAccessBootstrapController,
  type UtilitiesOperatorAuthPort,
} from '@/utilities/useUtilitiesAccessBootstrapController';
import { useOperatorDatasetWorkspaceController } from '@/utilities/useOperatorDatasetWorkspaceController';
import type {
  OperatorBrowserEffects,
  UtilitiesOperatorService,
} from '@/utilities/utilitiesOperatorService';

interface Call {
  method: string;
  input?: unknown;
}

const calls: Call[] = [];
const record = (method: string, input?: unknown) => calls.push({ method, input });
const countCalls = (method: string) => calls.filter(call => call.method === method).length;
const lastInput = (method: string) => {
  const call = [...calls].reverse().find(candidate => candidate.method === method);
  assert.ok(call, 'Expected a ' + method + ' call.');
  return call.input;
};

const datasets = [
  {
    datasetId: 'dataset-3314',
    displayName: 'Mechanical Mustangs 2026',
    teamNumber: 3314,
    season: 2026,
  },
  { datasetId: 'dataset-practice', displayName: 'Practice dataset', season: 2026 },
];
let joinedDevices = [
  { deviceId: 'scout-red', displayName: 'Red tablet' },
  { deviceId: 'scout-blue', displayName: 'Blue tablet' },
];
let cleanupAuthorityState = {
  state: 'ready' as const,
  datasetId: 'dataset-3314',
  deviceId: 'utilities-cleanup-device',
  deviceDisplayName: 'Utilities cleanup session',
};
let cleanupDisconnectFailuresRemaining = 0;
let createDatasetGate: Promise<void> | null = null;
const rejoinBatches = [
  {
    batchId: 'rejoin-a',
    submittedAt: 1_000,
    submittedByDisplayName: 'Recovered tablet',
    entryCount: 2,
    status: 'partially-reviewed' as const,
  },
  {
    batchId: 'rejoin-b',
    submittedAt: 2_000,
    submittedByDisplayName: 'Backup tablet',
    entryCount: 1,
    status: 'pending' as const,
  },
];

function artifact(credentialId: string) {
  return {
    credentialId,
    json: JSON.stringify({
      datasetId: 'dataset-3314',
      credentialId,
      credentialSecret: credentialId + '-serialized-secret',
    }),
  };
}

let failCleanupAt = 0;
const service: UtilitiesOperatorService = {
  async createDataset(input) {
    record('create-dataset', input);
    await createDatasetGate;
    return {
      dataset: {
        datasetId: 'dataset-3314',
        displayName: input.displayName,
        teamNumber: input.teamNumber,
        season: input.season,
      },
      joinArtifact: artifact('join-created'),
    };
  },
  async listOwnedDatasets() {
    record('list-owned');
    return structuredClone(datasets);
  },
  async openDataset(input) {
    record('open', input);
    const dataset = datasets.find(candidate => candidate.datasetId === input.datasetId);
    if (!dataset) throw new Error('Unknown owned dataset.');
    return {
      dataset: { datasetId: dataset.datasetId, displayName: dataset.displayName },
      joinedDevices: structuredClone(joinedDevices),
    };
  },
  async getDatasetHealth(input) {
    record('health', input);
    return {
      state: 'available',
      documentCount: 42,
      joinedDeviceCount: joinedDevices.length,
      currentCursor: 51,
      checkedAt: 3_000,
    };
  },
  async serializeCurrentJoinArtifact(input) {
    record('serialize-current-artifact', input);
    return null;
  },
  async disconnectEveryone(input) {
    record('global-reset', input);
    joinedDevices = [];
    return artifact('join-global-reset');
  },
  async rotateJoinCredential(input) {
    record('rotate', input);
    return artifact('join-replacement');
  },
  getCleanupAuthorityState() {
    return structuredClone(cleanupAuthorityState);
  },
  async createCleanupProvisioningArtifact(input) {
    record('create-cleanup-artifact', input);
    return {
      credentialId: 'cleanup-credential',
      provisionedDeviceId: input.deviceId,
      json: JSON.stringify(input),
    };
  },
  async provisionCleanupAuthority(input) {
    record('provision-cleanup', input);
    return structuredClone(cleanupAuthorityState);
  },
  async disconnectCleanupAuthority() {
    record('disconnect-cleanup');
    if (cleanupDisconnectFailuresRemaining > 0) {
      cleanupDisconnectFailuresRemaining -= 1;
      cleanupAuthorityState = {
        state: 'disconnect-failed' as const,
        datasetId: 'dataset-3314',
        deviceId: 'utilities-cleanup-device',
        deviceDisplayName: 'Utilities cleanup session',
        expiresAt: 60_000,
        message: 'Cleanup deprovision transport failed. Retry disconnect.',
      };
      throw new Error('Cleanup deprovision transport failed.');
    }
    cleanupAuthorityState = { state: 'unprovisioned' };
  },
  async clearSensitiveState() {
    record('clear-sensitive');
    cleanupAuthorityState = { state: 'unprovisioned' };
  },
  acknowledgeGlobalReset(input) {
    record('acknowledge-global-reset', input);
    cleanupAuthorityState = { state: 'unprovisioned' };
  },
  async cleanupCanonicalDocuments(input) {
    record('cleanup', input);
    if (countCalls('cleanup') === failCleanupAt) throw new Error('Connection lost');
  },
  async revokeJoinedDevice(input) {
    record('revoke', input);
    joinedDevices = joinedDevices.filter(device => device.deviceId !== input.deviceId);
  },
  async listRejoinBatches(input) {
    record('list-rejoin', input);
    return structuredClone(rejoinBatches);
  },
  async previewRejoinBatch(input) {
    record('preview-rejoin', input);
    return {
      batchId: input.batchId,
      submittedByDisplayName: input.batchId === 'rejoin-a' ? 'Recovered tablet' : 'Backup tablet',
      revokedDeviceDisplayName: 'Revoked tablet',
      entries: [
        {
          entryId: input.batchId + '-entry',
          documentId: '2026miket::qm1::3314::red',
          documentType: 'match-scouting-entry',
          entryStatus: 'pending',
          previewStatus: 'manual-conflict',
          submittedPayload: { score: 12 },
        },
      ],
    };
  },
  async reviewRejoinEntries(input) {
    record('review-rejoin', input);
  },
  async reconsiderHeldRejoinEntry(input) {
    record('reconsider-rejoin', input);
  },
};

const singleSpaceService: UtilitiesOperatorService = {
  ...service,
  async listOwnedDatasets() {
    return structuredClone(datasets.slice(0, 1));
  },
  async serializeCurrentJoinArtifact() {
    return artifact('join-saved');
  },
};
const emptyService: UtilitiesOperatorService = {
  ...service,
  async listOwnedDatasets() {
    return [];
  },
};

const browserEffects: OperatorBrowserEffects = {
  async copyText(text) {
    record('browser-copy', text);
  },
  downloadText(input) {
    record('browser-download', input);
  },
};

window.localStorage.clear();
let currentSession = {
  uid: 'operator-one',
  displayName: 'Ada Operator',
  email: 'ada@example.test',
};
let sessionListener: ((session: typeof currentSession | null) => void) | undefined;
const auth: UtilitiesOperatorAuthPort = {
  authEmulatorEnabled: true,
  getCurrentSession: () => currentSession,
  observeSession(listener) {
    sessionListener = listener;
    listener(currentSession);
    return () => {
      sessionListener = undefined;
    };
  },
  async signInWithGoogle() {
    return currentSession;
  },
  async signInWithEmailPassword() {
    return currentSession;
  },
  async createEmulatorOperator() {
    return currentSession;
  },
  async signOut() {
    currentSession = null as never;
    sessionListener?.(null);
  },
};

const accessHook = renderHook(
  () =>
    useUtilitiesAccessBootstrapController({
      auth,
      service,
      operatorDeviceId: 'utilities-device',
      browserEffects,
    }),
  { wrapper: ({ children }) => createElement(StrictMode, null, children) }
);

await waitFor(() => assert.equal(accessHook.result.current.state.authReady, true));
assert.equal(accessHook.result.current.state.session?.uid, 'operator-one');
act(() => accessHook.result.current.actions.onSignInWithGoogle());
await waitFor(() => {
  assert.equal(accessHook.result.current.state.authBusy, false);
  assert.equal(accessHook.result.current.state.status, 'Signed in with your team account.');
});
act(() => {
  accessHook.result.current.actions.onDatasetDisplayNameChange('Mechanical Mustangs 2026');
  accessHook.result.current.actions.onTeamNumberChange('3314');
  accessHook.result.current.actions.onSeasonChange('2026');
  accessHook.result.current.actions.onRecommendedEventKeysChange('2026miket, 2026oncmp');
});
await waitFor(() =>
  assert.equal(accessHook.result.current.state.datasetDisplayName, 'Mechanical Mustangs 2026')
);
act(() => accessHook.result.current.actions.onCreateDataset());
await waitFor(() =>
  assert.equal(accessHook.result.current.state.created?.joinArtifact.credentialId, 'join-created')
);
assert.deepEqual(lastInput('create-dataset'), {
  displayName: 'Mechanical Mustangs 2026',
  operatorDeviceId: 'utilities-device',
  teamNumber: 3314,
  season: 2026,
  recommendedEventKeys: ['2026miket', '2026oncmp'],
});
act(() => accessHook.result.current.actions.onCopyCreatedJoinArtifact());
await waitFor(() => assert.equal(lastInput('browser-copy'), artifact('join-created').json));
act(() => accessHook.result.current.actions.onDownloadCreatedJoinArtifact());
assert.deepEqual(lastInput('browser-download'), {
  fileName: 'mechanical-mustangs-2026-join-artifact.json',
  text: artifact('join-created').json,
  mediaType: 'application/json',
});
act(() =>
  accessHook.result.current.actions.onGlobalResetAcknowledged({ datasetId: 'dataset-3314' })
);
assert.deepEqual(lastInput('acknowledge-global-reset'), { datasetId: 'dataset-3314' });
assert.equal(
  accessHook.result.current.state.created,
  null,
  'authoritative global reset clears the matching creation-card join artifact'
);

let releaseCreateDataset: (() => void) | undefined;
createDatasetGate = new Promise(resolve => {
  releaseCreateDataset = resolve;
});
act(() => accessHook.result.current.actions.onCreateDataset());
await waitFor(() => assert.equal(countCalls('create-dataset'), 2));
act(() => {
  currentSession = null as never;
  sessionListener?.(null);
});
await waitFor(() => assert.equal(accessHook.result.current.state.session, null));
act(() => releaseCreateDataset?.());
await waitFor(() => assert.equal(accessHook.result.current.state.datasetBusy, false));
assert.equal(
  accessHook.result.current.state.created,
  null,
  'an in-flight create response cannot resurrect a join secret after session invalidation'
);
createDatasetGate = null;
accessHook.unmount();
calls.length = 0;

cleanupAuthorityState = {
  state: 'ready' as const,
  datasetId: 'dataset-3314',
  deviceId: 'utilities-cleanup-device',
  deviceDisplayName: 'Utilities cleanup session',
};
const acknowledgeGlobalReset = (input: { datasetId: string }) => {
  record('access-global-reset', input);
  service.acknowledgeGlobalReset(input);
};
const { result } = renderHook(() =>
  useOperatorDatasetWorkspaceController(service, {
    browserEffects,
    onGlobalResetAcknowledged: acknowledgeGlobalReset,
  })
);

await waitFor(() => {
  assert.equal(result.current.state.busyAction, undefined);
  assert.equal(result.current.state.ownedDatasets.length, 2);
});
assert.equal(
  result.current.state.selectedOwnedDatasetId,
  '',
  'with several spaces nothing opens until the owner chooses one'
);
assert.equal(countCalls('open'), 0);

act(() => result.current.actions.onSelectedOwnedDatasetIdChange('dataset-3314'));
await waitFor(() => assert.equal(result.current.state.activeDataset?.datasetId, 'dataset-3314'));
await waitFor(() => assert.equal(result.current.state.busyAction, undefined));
assert.deepEqual(lastInput('open'), { datasetId: 'dataset-3314' });
assert.deepEqual(lastInput('serialize-current-artifact'), { datasetId: 'dataset-3314' });
assert.equal(
  result.current.state.currentJoinArtifact,
  null,
  'a legacy space without a saved invite still opens'
);
assert.equal(result.current.state.selectedRejoinBatchId, 'rejoin-a');

act(() => result.current.actions.onRotationAcknowledgedChange(true));
act(() => result.current.actions.onSelectedOwnedDatasetIdChange('dataset-9999'));
assert.equal(result.current.state.activeDataset, null);
await waitFor(() => assert.match(result.current.state.error ?? '', /Unknown owned dataset/));
assert.equal(result.current.state.busyAction, undefined);
assert.equal(
  result.current.state.selectedOwnedDatasetId,
  'dataset-9999',
  'a failed open keeps the choice so it can be retried'
);
const opensBeforeRetry = countCalls('open');
act(() => result.current.actions.onRetryOpenDataset());
await waitFor(() => assert.equal(countCalls('open'), opensBeforeRetry + 1));
assert.deepEqual(lastInput('open'), { datasetId: 'dataset-9999' });
await waitFor(() => assert.equal(result.current.state.busyAction, undefined));
assert.equal(result.current.state.rotationAcknowledged, false);
assert.equal(result.current.state.selectedRejoinBatchId, '');
const previousRotations = countCalls('rotate');
act(() => result.current.actions.onRotateJoinCredential());
await waitFor(() => assert.match(result.current.state.error ?? '', /Open a team space/));
assert.equal(countCalls('rotate'), previousRotations);
act(() => result.current.actions.onSelectedOwnedDatasetIdChange('dataset-3314'));
await waitFor(() => assert.equal(result.current.state.activeDataset?.datasetId, 'dataset-3314'));
assert.equal(result.current.state.error, undefined);

act(() => result.current.actions.onRefreshHealth());
await waitFor(() => assert.match(result.current.state.status ?? '', /Updated the status/));
assert.deepEqual(lastInput('health'), { datasetId: 'dataset-3314' });

const rotationsBeforeGate = countCalls('rotate');
act(() => result.current.actions.onRotateJoinCredential());
await waitFor(() => assert.match(result.current.state.error ?? '', /Confirm/));
assert.equal(
  countCalls('rotate'),
  rotationsBeforeGate,
  'the controller enforces rotation acknowledgement'
);
act(() => result.current.actions.onRotationAcknowledgedChange(true));
act(() => result.current.actions.onRotateJoinCredential());
await waitFor(() =>
  assert.equal(result.current.state.replacementJoinArtifact?.credentialId, 'join-replacement')
);
assert.deepEqual(lastInput('rotate'), { datasetId: 'dataset-3314' });
assert.equal(result.current.state.rotationAcknowledged, false);

act(() => result.current.actions.onCopyJoinArtifact('replacement'));
await waitFor(() => assert.equal(lastInput('browser-copy'), artifact('join-replacement').json));

act(() => result.current.actions.onDownloadJoinArtifact('replacement'));
await waitFor(() => assert.equal(countCalls('browser-download'), 1));
assert.deepEqual(lastInput('browser-download'), {
  fileName: 'mechanical-mustangs-2026-replacement-join-artifact.json',
  text: artifact('join-replacement').json,
  mediaType: 'application/json',
});

act(() => {
  result.current.actions.onCleanupTargetsTextChange(
    'match-scouting-entry|2026miket::qm1::3314::red\nscout-profile|ada'
  );
  result.current.actions.onCleanupReasonChange('Remove duplicated records');
  result.current.actions.onCleanupAcknowledgedChange(true);
});
const healthBeforeCleanup = countCalls('health');
act(() => result.current.actions.onCleanupCanonicalDocuments());
await waitFor(() => assert.equal(countCalls('cleanup'), 1));
await waitFor(() => assert.equal(result.current.state.busyAction, undefined));
assert.deepEqual(lastInput('cleanup'), {
  datasetId: 'dataset-3314',
  targets: [
    {
      documentType: 'match-scouting-entry',
      documentId: '2026miket::qm1::3314::red',
    },
    { documentType: 'scout-profile', documentId: 'ada' },
  ],
  reason: 'Remove duplicated records',
});
assert.ok(countCalls('health') > healthBeforeCleanup, 'cleanup refreshes dataset projections');
assert.equal(result.current.state.cleanupTargetsText, '');
const lines = Array.from({ length: 12 }, (_, i) => 'scout-profile|scout' + i);
act(() => {
  result.current.actions.onCleanupTargetsTextChange(lines.join('\n'));
  result.current.actions.onCleanupReasonChange('Duplicates');
  result.current.actions.onCleanupAcknowledgedChange(true);
});
failCleanupAt = countCalls('cleanup') + 2;
act(() => result.current.actions.onCleanupCanonicalDocuments());
await waitFor(() => assert.match(result.current.state.error ?? '', /5 of 12/));
assert.equal(result.current.state.cleanupTargetsText, lines.slice(5).join('\n'));
assert.equal(result.current.state.cleanupAcknowledged, false);
assert.equal(result.current.state.cleanupReason, 'Duplicates');
assert.equal(result.current.state.cleanupProgress, undefined);
act(() => result.current.actions.onCleanupAcknowledgedChange(true));
act(() => result.current.actions.onCleanupCanonicalDocuments());
await waitFor(() => assert.match(result.current.state.status ?? '', /Removed 7/));
assert.equal(countCalls('cleanup'), failCleanupAt + 2);
assert.deepEqual(lastInput('cleanup'), {
  datasetId: 'dataset-3314',
  reason: 'Duplicates',
  targets: ['scout10', 'scout11'].map(documentId => ({
    documentId,
    documentType: 'scout-profile',
  })),
});
assert.equal(result.current.state.cleanupTargetsText, '');

act(() => {
  result.current.actions.onRevocationTargetDeviceIdChange('scout-blue');
  result.current.actions.onRevocationAcknowledgedChange(true);
});
act(() => result.current.actions.onRevokeDevice());
await waitFor(() => assert.equal(countCalls('revoke'), 1));
await waitFor(() => assert.equal(result.current.state.busyAction, undefined));
assert.deepEqual(lastInput('revoke'), { datasetId: 'dataset-3314', deviceId: 'scout-blue' });
assert.deepEqual(
  result.current.state.joinedDevices.map(device => device.deviceId),
  ['scout-red']
);

act(() => result.current.actions.onSelectedRejoinBatchIdChange('rejoin-b'));
await waitFor(() => assert.equal(result.current.state.rejoinPreview?.batchId, 'rejoin-b'));
assert.deepEqual(lastInput('preview-rejoin'), { datasetId: 'dataset-3314', batchId: 'rejoin-b' });
const decision = {
  entryId: 'rejoin-b-entry',
  action: 'approve' as const,
  resolution: 'use-submitted' as const,
};
act(() => result.current.actions.onReviewRejoinEntries([decision]));
await waitFor(() => assert.equal(countCalls('review-rejoin'), 1));
await waitFor(() => assert.equal(result.current.state.busyAction, undefined));
assert.deepEqual(lastInput('review-rejoin'), {
  datasetId: 'dataset-3314',
  batchId: 'rejoin-b',
  decisions: [decision],
});
act(() => result.current.actions.onReconsiderHeldRejoinEntry('held-entry'));
await waitFor(() => assert.equal(countCalls('reconsider-rejoin'), 1));
await waitFor(() => assert.equal(result.current.state.busyAction, undefined));
assert.deepEqual(lastInput('reconsider-rejoin'), {
  datasetId: 'dataset-3314',
  batchId: 'rejoin-b',
  entryId: 'held-entry',
});

const resetsBeforeNameGate = countCalls('global-reset');
act(() => result.current.actions.onGlobalResetConfirmationChange('Mechanical Mustangs'));
act(() => result.current.actions.onGlobalResetAndRotate());
await waitFor(() => assert.match(result.current.state.error ?? '', /exact team space name/));
assert.equal(countCalls('global-reset'), resetsBeforeNameGate);
act(() => result.current.actions.onGlobalResetConfirmationChange('Mechanical Mustangs 2026'));
const disconnectsBeforeGlobalReset = countCalls('disconnect-cleanup');
act(() => result.current.actions.onGlobalResetAndRotate());
await waitFor(() =>
  assert.equal(result.current.state.replacementJoinArtifact?.credentialId, 'join-global-reset')
);
assert.deepEqual(lastInput('global-reset'), {
  datasetId: 'dataset-3314',
  confirmation: 'Mechanical Mustangs 2026',
});
const resetInvite = { datasetId: 'dataset-3314' };
assert.deepEqual(lastInput('acknowledge-global-reset'), resetInvite);
assert.deepEqual(lastInput('access-global-reset'), resetInvite);
assert.equal(
  countCalls('disconnect-cleanup'),
  disconnectsBeforeGlobalReset,
  'an authoritative global reset clears invalid local capability state without remote deprovision'
);
assert.deepEqual(result.current.state.joinedDevices, []);
assert.equal(
  window.localStorage.length,
  0,
  'controller state and serialized secrets are never persisted'
);
cleanupAuthorityState = {
  state: 'ready' as const,
  datasetId: 'dataset-3314',
  deviceId: 'utilities-cleanup-device',
  deviceDisplayName: 'Utilities cleanup session',
};
cleanupDisconnectFailuresRemaining = 1;
act(() => result.current.actions.onDisconnectCleanupAuthority());
await waitFor(() =>
  assert.match(result.current.state.error ?? '', /deprovision transport failed/i)
);
assert.equal(
  (result.current.state.cleanupAuthority as { state: string }).state,
  'disconnect-failed',
  'the controller projects a retryable Cleanup disconnect failure'
);
act(() => result.current.actions.onDisconnectCleanupAuthority());
await waitFor(() => assert.equal(result.current.state.cleanupAuthority.state, 'unprovisioned'));

// One owned space opens by itself, exactly once, including under StrictMode.
{
  const [ownedDataset] = datasets;
  const opensBefore = countCalls('open');
  const single = renderHook(
    () =>
      useOperatorDatasetWorkspaceController(singleSpaceService, {
        onGlobalResetAcknowledged: () => undefined,
        browserEffects,
      }),
    { wrapper: ({ children }) => createElement(StrictMode, null, children) }
  );
  await waitFor(() =>
    assert.equal(single.result.current.state.activeDataset?.datasetId, ownedDataset.datasetId)
  );
  await waitFor(() => assert.equal(single.result.current.state.busyAction, undefined));
  assert.equal(single.result.current.state.selectedOwnedDatasetId, ownedDataset.datasetId);
  assert.equal(single.result.current.state.currentJoinArtifact?.credentialId, 'join-saved');
  assert.equal(countCalls('open'), opensBefore + 1);
  single.unmount();

  const empty = renderHook(() =>
    useOperatorDatasetWorkspaceController(emptyService, {
      onGlobalResetAcknowledged: () => undefined,
      browserEffects,
    })
  );
  await waitFor(() => assert.equal(empty.result.current.state.busyAction, undefined));
  assert.equal(empty.result.current.state.activeDataset, null);
  assert.equal(empty.result.current.state.error, undefined);
  assert.equal(countCalls('open'), opensBefore + 1, 'an owner without a space opens nothing');
  empty.unmount();
}

console.log('Utilities operator controller contract passed.');
