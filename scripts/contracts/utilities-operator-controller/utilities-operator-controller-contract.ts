import assert from 'node:assert/strict';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, StrictMode } from 'react';
import { File as NodeFile } from 'node:buffer';
import { createBrowserUtilitiesRecoveryAgentPort } from '@/utilities/browserUtilitiesOperatorService';
import type { RemoteSyncUtilitiesBinding } from '@/remoteSyncComposition';
import {
  useUtilitiesAccessBootstrapController,
  type UtilitiesOperatorAuthPort,
} from '@/utilities/useUtilitiesAccessBootstrapController';
import { useOperatorDatasetWorkspaceController } from '@/utilities/useOperatorDatasetWorkspaceController';
import type {
  OperatorBrowserEffects,
  UtilitiesOperatorService,
  UtilitiesRecoveryAgentPort,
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

let snapshots = [
  { snapshotId: 'snapshot-1', label: 'Before cleanup', createdAt: 4_000, documentCount: 42 },
];
let emergencyOverridePending = false;
const recoveryPort: UtilitiesRecoveryAgentPort = {
  async connect(input) {
    record('recovery-connect', input);
    return {
      state: 'connected',
      endpoint: input.endpoint,
      message: 'Accepted ' + input.bearerToken + ' with ' + input.nonce,
    };
  },
  async getStatus(input) {
    record('recovery-status', input);
    return { state: 'connected', endpoint: input.endpoint, message: 'Team agent ready.' };
  },
  clearSensitiveState() {
    record('recovery-clear-sensitive');
  },
  async globalResetAndRotate(input) {
    record('global-reset', input);
    joinedDevices = [];
    return artifact('join-global-reset');
  },
  async listSnapshots(input) {
    record('list-snapshots', input);
    return structuredClone(snapshots);
  },
  async createSnapshot(input) {
    record('create-snapshot', input);
    const snapshot = {
      snapshotId: 'snapshot-new',
      label: input.label,
      createdAt: 5_000,
      documentCount: 42,
    };
    snapshots = [...snapshots, snapshot];
    return structuredClone(snapshot);
  },
  async downloadSnapshot(input) {
    record('download-snapshot', input);
    return { fileName: input.snapshotId + '.json', json: JSON.stringify(input) };
  },
  async inspectSnapshot(input) {
    record('inspect-snapshot', { fileName: input.file.name });
    const mismatch = input.file.name.includes('mismatch');
    return {
      snapshotId: mismatch ? 'snapshot-mismatch' : 'snapshot-imported',
      fileName: input.file.name,
      datasetId: mismatch ? 'dataset-other' : 'dataset-3314',
      datasetName: mismatch ? 'Other dataset' : 'Mechanical Mustangs 2026',
      createdAt: 6_000,
      documentCount: 40,
    };
  },
  async restoreSnapshot(input) {
    record('restore-snapshot', input);
    if (!input.emergencyOverrideAcknowledged) {
      emergencyOverridePending = true;
      return {
        status: 'emergency-override-required',
        message: 'Automatic pre-restore safety snapshot failed.',
      };
    }
    assert.equal(
      emergencyOverridePending,
      true,
      'the Recovery port retains an opaque emergency token from the first attempt'
    );
    emergencyOverridePending = false;
    return { status: 'restored' };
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
      recoveryPort,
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
  useOperatorDatasetWorkspaceController(service, recoveryPort, {
    browserEffects,
    onGlobalResetAcknowledged: acknowledgeGlobalReset,
  })
);

await waitFor(() => {
  assert.equal(result.current.state.busyAction, undefined);
  assert.equal(result.current.state.ownedDatasets.length, 2);
});
assert.equal(result.current.state.selectedOwnedDatasetId, 'dataset-3314');

act(() => result.current.actions.onReopenDataset());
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
assert.equal(result.current.state.rotationAcknowledged, false);
assert.equal(result.current.state.selectedRejoinBatchId, '');
const previousRotations = countCalls('rotate');
act(() => result.current.actions.onRotateJoinCredential());
await waitFor(() => assert.match(result.current.state.error ?? '', /Open a team space/));
assert.equal(countCalls('rotate'), previousRotations);
act(() => result.current.actions.onSelectedOwnedDatasetIdChange('dataset-3314'));
act(() => result.current.actions.onReopenDataset());
await waitFor(() => assert.equal(result.current.state.activeDataset?.datasetId, 'dataset-3314'));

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

const resetsBeforeRecoveryConnection = countCalls('global-reset');
act(() => result.current.actions.onGlobalResetAndRotate());
await waitFor(() => assert.match(result.current.state.error ?? '', /Connect the backup tool/i));
assert.equal(countCalls('global-reset'), resetsBeforeRecoveryConnection);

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

act(() => {
  result.current.actions.onRecoveryAgentEndpointChange('http://127.0.0.1:43114');
  result.current.actions.onRecoveryAgentTokenChange('agent-one-time-secret');
  result.current.actions.onRecoveryAgentNonceChange('agent-one-time-nonce');
});
act(() => result.current.actions.onConnectRecoveryAgent());
await waitFor(() => assert.equal(result.current.state.recoveryAgent.state, 'connected'));
await waitFor(() => assert.equal(result.current.state.busyAction, undefined));
assert.deepEqual(lastInput('recovery-connect'), {
  endpoint: 'http://127.0.0.1:43114',
  bearerToken: 'agent-one-time-secret',
  nonce: 'agent-one-time-nonce',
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
  datasetName: 'Mechanical Mustangs 2026',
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
assert.equal(result.current.state.recoveryAgentToken, '', 'the one-time agent token is cleared');
assert.equal(result.current.state.recoveryAgentNonce, '', 'the one-time agent nonce is cleared');
assert.doesNotMatch(JSON.stringify(result.current.state), /agent-one-time-secret/);
assert.doesNotMatch(JSON.stringify(result.current.state), /agent-one-time-nonce/);
assert.equal(result.current.state.recoveryAgent.message, 'Accepted [redacted] with [redacted]');
assert.equal(
  window.localStorage.length,
  0,
  'controller state and serialized secrets are never persisted'
);
assert.doesNotMatch(
  JSON.stringify(calls.filter(call => call.method.startsWith('browser-'))),
  /agent-one-time-secret/
);
assert.doesNotMatch(
  JSON.stringify(calls.filter(call => call.method.startsWith('browser-'))),
  /agent-one-time-nonce/
);

act(() => result.current.actions.onRefreshRecoveryAgentStatus());
await waitFor(() => assert.equal(countCalls('recovery-status'), 1));
assert.deepEqual(lastInput('recovery-status'), { endpoint: 'http://127.0.0.1:43114' });

act(() => result.current.actions.onSnapshotLabelChange('Before elimination cleanup'));
act(() => result.current.actions.onCreateSnapshot());
await waitFor(() => assert.equal(countCalls('create-snapshot'), 1));
await waitFor(() => assert.equal(result.current.state.busyAction, undefined));
assert.deepEqual(lastInput('create-snapshot'), {
  datasetId: 'dataset-3314',
  label: 'Before elimination cleanup',
});
assert.equal(result.current.state.snapshotLabel, '');
assert.ok(result.current.state.snapshots.some(snapshot => snapshot.snapshotId === 'snapshot-new'));

act(() => result.current.actions.onDownloadSnapshot('snapshot-new'));
await waitFor(() => assert.equal(countCalls('download-snapshot'), 1));
await waitFor(() => assert.equal(result.current.state.busyAction, undefined));
assert.deepEqual(lastInput('download-snapshot'), {
  datasetId: 'dataset-3314',
  snapshotId: 'snapshot-new',
});
assert.deepEqual(lastInput('browser-download'), {
  fileName: 'snapshot-new.json',
  text: JSON.stringify({ datasetId: 'dataset-3314', snapshotId: 'snapshot-new' }),
  mediaType: 'application/json',
});

const matchingFile = new File(['{}'], 'matching-snapshot.json', { type: 'application/json' });
act(() => result.current.actions.onImportSnapshot(matchingFile));
await waitFor(() =>
  assert.equal(result.current.state.importedSnapshot?.snapshotId, 'snapshot-imported')
);
act(() => result.current.actions.onRestoreConfirmationChange('Mechanical Mustangs 2026'));
const restoresBeforeReasonGate = countCalls('restore-snapshot');
act(() => result.current.actions.onRestoreImportedSnapshot());
await waitFor(() => assert.match(result.current.state.error ?? '', /restore reason/i));
assert.equal(
  countCalls('restore-snapshot'),
  restoresBeforeReasonGate,
  'restore requires operator attribution'
);
act(() => result.current.actions.onRestoreReasonChange('  Roll back corrupted scouting imports  '));
act(() => result.current.actions.onRestoreImportedSnapshot());
await waitFor(() => assert.equal(countCalls('restore-snapshot'), 1));
await waitFor(() => assert.equal(result.current.state.busyAction, undefined));
assert.equal(result.current.state.emergencyRestoreRequired, true);
assert.deepEqual(lastInput('restore-snapshot'), {
  datasetId: 'dataset-3314',
  snapshot: {
    snapshotId: 'snapshot-imported',
    fileName: 'matching-snapshot.json',
    datasetId: 'dataset-3314',
    datasetName: 'Mechanical Mustangs 2026',
    createdAt: 6_000,
    documentCount: 40,
  },
  typedDatasetName: 'Mechanical Mustangs 2026',
  reason: 'Roll back corrupted scouting imports',
  emergencyOverrideAcknowledged: false,
});
act(() => result.current.actions.onRestoreImportedSnapshot());
await waitFor(() => assert.match(result.current.state.error ?? '', /without a new backup/));
assert.equal(countCalls('restore-snapshot'), 1, 'an emergency retry requires acknowledgement');
act(() => result.current.actions.onEmergencyRestoreAcknowledgedChange(true));
act(() => result.current.actions.onRestoreImportedSnapshot());
await waitFor(() => assert.equal(countCalls('restore-snapshot'), 2));
await waitFor(() => assert.equal(result.current.state.busyAction, undefined));
assert.equal(
  (lastInput('restore-snapshot') as { emergencyOverrideAcknowledged: boolean })
    .emergencyOverrideAcknowledged,
  true
);
assert.equal(result.current.state.importedSnapshot, null);
assert.equal(
  result.current.state.restoreReason,
  '',
  'successful restore clears the attributed reason'
);

const mismatchedFile = new File(['{}'], 'mismatch-snapshot.json', { type: 'application/json' });
act(() => result.current.actions.onImportSnapshot(mismatchedFile));
await waitFor(() =>
  assert.equal(result.current.state.importedSnapshot?.snapshotId, 'snapshot-mismatch')
);
act(() => result.current.actions.onRestoreConfirmationChange('Mechanical Mustangs 2026'));
act(() => result.current.actions.onRestoreImportedSnapshot());
await waitFor(() => assert.match(result.current.state.error ?? '', /different team space/));
assert.equal(
  countCalls('restore-snapshot'),
  2,
  'exact-name confirmation cannot restore another dataset'
);
act(() => result.current.actions.onEmergencyRestoreAcknowledgedChange(true));
act(() => result.current.actions.onRestoreImportedSnapshot());
await waitFor(() => assert.match(result.current.state.error ?? '', /different team space/));
assert.equal(
  countCalls('restore-snapshot'),
  2,
  'an acknowledgement never bypasses snapshot dataset identity'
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

// Exercise the production controller/Recovery-port seam, not an idealized
// restore mock: the real port retains opaque expiring capabilities privately.
{
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  const fingerprint = 'controller-recovery-contract-deployment';
  const imported = {
    protocolVersion: 1,
    snapshotId: 'controller-expiry-snapshot',
    snapshotLabel: 'Before competition',
    createdAt: 500,
    createdBy: { actorDeviceId: 'recovery-agent', actorDisplayName: 'Recovery agent' },
    dataset: {
      datasetId: datasets[0].datasetId,
      displayName: datasets[0].displayName,
      createdAt: 1,
      createdByDeviceId: 'creator',
    },
    cursor: 0,
    documents: [],
  };
  const requests: Array<{ emergencyOverrideToken?: string }> = [];
  const staleToken = 'expired-controller-override';
  const freshToken = 'fresh-controller-override';
  globalThis.fetch = async (input, init = {}) => {
    const route = new URL(String(input)).pathname;
    if (route === '/v1/health') {
      return Response.json({
        ok: true,
        data: {
          protocolVersion: 2,
          status: 'ready',
          checkedAt: now,
          deploymentFingerprint: fingerprint,
          maxPortableSnapshotBytes: 50 * 1024 * 1024,
        },
      });
    }
    if (route.endsWith('/snapshots')) return Response.json({ ok: true, data: [] });
    assert.ok(route.endsWith('/restore'), 'unexpected real-port test route: ' + route);
    const body = JSON.parse(String(init.body)) as { emergencyOverrideToken?: string };
    requests.push(body);
    assert.notEqual(
      body.emergencyOverrideToken,
      staleToken,
      'expired capability must never cross HTTP'
    );
    if (body.emergencyOverrideToken === freshToken) {
      return Response.json({
        ok: true,
        data: {
          status: 'restored',
          restoredDocuments: [],
          cursor: 0,
          event: {
            datasetId: imported.dataset.datasetId,
            eventId: 'controller-expiry-restore',
            eventType: 'restore',
            actorDeviceId: 'recovery-agent',
            actorDisplayName: 'Recovery agent',
            occurredAt: now,
            snapshotId: imported.snapshotId,
            snapshotLabel: imported.snapshotLabel,
          },
        },
      });
    }
    return Response.json({
      ok: true,
      data: {
        status: 'emergency-override-required',
        safetySnapshotError:
          requests.length === 1
            ? 'First safety snapshot failure.'
            : 'Fresh safety snapshot failure.',
        emergencyOverrideToken: requests.length === 1 ? staleToken : freshToken,
        emergencyOverrideExpiresAt: now + 60_000,
      },
    });
  };
  const realPort = createBrowserUtilitiesRecoveryAgentPort(
    { getRecoveryDeploymentFingerprint: async () => fingerprint } as RemoteSyncUtilitiesBinding,
    { actorDeviceId: 'controller-operator', actorDisplayName: 'Controller operator' }
  );
  const live = renderHook(() =>
    useOperatorDatasetWorkspaceController(service, realPort, {
      onGlobalResetAcknowledged: () => undefined,
      browserEffects,
    })
  );
  try {
    await waitFor(() => assert.equal(live.result.current.state.busyAction, undefined));
    act(() => {
      live.result.current.actions.onRecoveryAgentEndpointChange('http://127.0.0.1:43114');
      live.result.current.actions.onRecoveryAgentTokenChange('b'.repeat(40));
      live.result.current.actions.onRecoveryAgentNonceChange('n'.repeat(20));
    });
    act(() => live.result.current.actions.onConnectRecoveryAgent());
    await waitFor(() => assert.equal(live.result.current.state.recoveryAgent.state, 'connected'));
    const file = new NodeFile([JSON.stringify(imported)], 'expiry-snapshot.json', {
      type: 'application/json',
    });
    act(() => live.result.current.actions.onImportSnapshot(file as File));
    await waitFor(() =>
      assert.equal(live.result.current.state.importedSnapshot?.snapshotId, imported.snapshotId)
    );
    act(() => {
      live.result.current.actions.onRestoreConfirmationChange(imported.dataset.displayName);
      live.result.current.actions.onRestoreReasonChange('Recover the competition dataset.');
    });
    act(() => live.result.current.actions.onRestoreImportedSnapshot());
    await waitFor(() => assert.equal(live.result.current.state.emergencyRestoreRequired, true));
    assert.equal(live.result.current.state.emergencyRestoreAcknowledged, false);
    assert.equal(requests.length, 1);

    now += 60_001;
    act(() => live.result.current.actions.onEmergencyRestoreAcknowledgedChange(true));
    act(() => live.result.current.actions.onRestoreImportedSnapshot());
    await waitFor(() =>
      assert.equal(
        live.result.current.state.emergencyRestoreFailureMessage,
        'Fresh safety snapshot failure.'
      )
    );
    assert.equal(live.result.current.state.emergencyRestoreRequired, true);
    assert.equal(
      live.result.current.state.emergencyRestoreAcknowledged,
      false,
      'the old acknowledgment cannot authorize the fresh challenge'
    );
    assert.equal(requests.length, 2);
    assert.equal(
      requests[1].emergencyOverrideToken,
      undefined,
      'expiry retry obtains a challenge without replaying the old capability'
    );
    assert.doesNotMatch(
      JSON.stringify(live.result.current.state),
      /expired-controller-override|fresh-controller-override/
    );

    act(() => live.result.current.actions.onRestoreImportedSnapshot());
    await waitFor(() => assert.match(live.result.current.state.error ?? '', /Confirm/));
    assert.equal(
      requests.length,
      2,
      'fresh warning must be acknowledged before any further HTTP request'
    );
    act(() => live.result.current.actions.onEmergencyRestoreAcknowledgedChange(true));
    act(() => live.result.current.actions.onRestoreImportedSnapshot());
    await waitFor(() => assert.equal(live.result.current.state.importedSnapshot, null));
    assert.equal(requests.length, 3);
    assert.equal(requests[2].emergencyOverrideToken, freshToken);
    assert.equal(live.result.current.state.emergencyRestoreRequired, false);
    assert.equal(live.result.current.state.emergencyRestoreAcknowledged, false);
  } finally {
    live.unmount();
    realPort.clearSensitiveState();
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
  }
}

console.log('Utilities operator controller contract passed.');
