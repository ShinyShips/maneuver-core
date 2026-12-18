import assert from 'node:assert/strict';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import {
  OperatorDatasetWorkspace,
  type OperatorDatasetWorkspaceActions,
  type OperatorDatasetWorkspaceState,
} from '@/utilities/OperatorDatasetWorkspace';
import { UtilitiesAccessBootstrapPanel } from '@/utilities/UtilitiesAccessBootstrapPanel';
import { OperatorRejoinRecoveryPanel } from '@/utilities/OperatorRejoinRecoveryPanel';
import type {
  UtilitiesAccessBootstrapActions,
  UtilitiesAccessBootstrapState,
} from '@/utilities/useUtilitiesAccessBootstrapController';

interface RecordedEvent {
  type: string;
  payload?: unknown;
}

const events = (
  globalThis as typeof globalThis & {
    __utilitiesOperatorEvents: RecordedEvent[];
  }
).__utilitiesOperatorEvents;
const record = (type: string, payload?: unknown) => events.push({ type, payload });

const initialState: OperatorDatasetWorkspaceState = {
  ownedDatasets: [
    {
      datasetId: 'dataset-3314',
      displayName: 'Mechanical Mustangs 2026',
      teamNumber: 3314,
      season: 2026,
    },
    { datasetId: 'dataset-9999', displayName: 'Practice dataset', season: 2026 },
  ],
  selectedOwnedDatasetId: 'dataset-3314',
  activeDataset: { datasetId: 'dataset-3314', displayName: 'Mechanical Mustangs 2026' },
  health: {
    state: 'available',
    documentCount: 42,
    joinedDeviceCount: 3,
    currentCursor: 51,
    checkedAt: 1_700_000_000_000,
  },
  currentJoinArtifact: {
    credentialId: 'join-current',
    json: JSON.stringify({ datasetId: 'dataset-3314', credentialId: 'join-current' }),
  },
  replacementJoinArtifact: {
    credentialId: 'join-replacement',
    json: JSON.stringify({ datasetId: 'dataset-3314', credentialId: 'join-replacement' }),
  },
  cleanupProvisioningArtifact: null,
  cleanupProvisioningTargetDeviceId: '',
  cleanupProvisioningArtifactJson: '',
  cleanupAuthority: { state: 'unprovisioned' },
  rotationAcknowledged: false,
  cleanupTargetsText: '',
  cleanupReason: '',
  cleanupAcknowledged: false,
  joinedDevices: [
    { deviceId: 'scout-a', displayName: 'Red 1 tablet' },
    { deviceId: 'scout-b', displayName: 'Blue 1 tablet' },
  ],
  revocationTargetDeviceId: '',
  revocationAcknowledged: false,
  globalResetConfirmation: '',
  rejoinBatches: [
    {
      batchId: 'rejoin-a',
      submittedAt: 1_700_000_000_100,
      submittedByDisplayName: 'Recovered tablet',
      entryCount: 2,
      status: 'partially-reviewed',
    },
    {
      batchId: 'rejoin-b',
      submittedAt: 1_700_000_000_200,
      submittedByDisplayName: 'Backup tablet',
      entryCount: 1,
      status: 'pending',
    },
  ],
  selectedRejoinBatchId: 'rejoin-a',
  rejoinPreview: {
    batchId: 'rejoin-a',
    submittedByDisplayName: 'Recovered tablet',
    revokedDeviceDisplayName: 'Old red tablet',
    entries: [
      {
        entryId: 'entry-conflict',
        documentId: '2026miket::qm1::3314::red',
        documentType: 'match-scouting-entry',
        entryStatus: 'pending',
        previewStatus: 'manual-conflict',
        conflictReason: 'Both copies changed the same score.',
        canonicalPayload: { score: 10 },
        submittedPayload: { score: 12 },
      },
      {
        entryId: 'entry-held',
        documentId: '2026miket::qm2::3314::red',
        documentType: 'match-scouting-entry',
        entryStatus: 'held',
        previewStatus: 'no-change',
        submittedPayload: { score: 8 },
      },
    ],
  },
  recoveryAgent: {
    state: 'disconnected',
    message: 'Enter the loopback endpoint and one-time token from the team-run agent.',
  },
  recoveryAgentEndpoint: '',
  recoveryAgentToken: '',
  recoveryAgentNonce: '',
  snapshotLabel: '',
  snapshots: [
    {
      snapshotId: 'snapshot-1',
      label: 'Before qualification 12 cleanup',
      createdAt: 1_700_000_000_300,
      documentCount: 40,
    },
  ],
  importedSnapshot: null,
  restoreConfirmation: '',
  restoreReason: '',
  emergencyRestoreRequired: false,
  emergencyRestoreAcknowledged: false,
};

function Harness() {
  const [state, setState] = useState(initialState);
  const actions: OperatorDatasetWorkspaceActions = {
    onSelectedOwnedDatasetIdChange(datasetId) {
      record('select-dataset', datasetId);
      setState(current => ({ ...current, selectedOwnedDatasetId: datasetId }));
    },
    onReopenDataset() {
      record('reopen-dataset', state.selectedOwnedDatasetId);
    },
    onRefreshHealth() {
      record('refresh-health');
    },
    onCopyJoinArtifact(kind) {
      record('copy-artifact', kind);
    },
    onDownloadJoinArtifact(kind) {
      record('download-artifact', kind);
    },
    onCleanupProvisioningTargetDeviceIdChange(cleanupProvisioningTargetDeviceId) {
      record('select-cleanup-device', cleanupProvisioningTargetDeviceId);
      setState(current => ({ ...current, cleanupProvisioningTargetDeviceId }));
    },
    onCreateCleanupProvisioningArtifact() {
      record('create-cleanup-artifact', state.cleanupProvisioningTargetDeviceId);
      setState(current => ({
        ...current,
        cleanupProvisioningArtifact: {
          credentialId: 'cleanup-credential',
          provisionedDeviceId: current.cleanupProvisioningTargetDeviceId,
          json: JSON.stringify({
            datasetId: 'dataset-3314',
            provisionedDeviceId: current.cleanupProvisioningTargetDeviceId,
            credentialSecret: 'transfer-only-cleanup-secret',
          }),
        },
      }));
    },
    onCopyCleanupProvisioningArtifact() {
      record('copy-cleanup-artifact');
    },
    onDownloadCleanupProvisioningArtifact() {
      record('download-cleanup-artifact');
    },
    onCleanupProvisioningArtifactJsonChange(cleanupProvisioningArtifactJson) {
      setState(current => ({ ...current, cleanupProvisioningArtifactJson }));
    },
    onProvisionCleanupAuthority() {
      record('provision-cleanup');
      setState(current => ({
        ...current,
        cleanupProvisioningArtifactJson: '',
        cleanupAuthority: {
          state: 'ready',
          datasetId: 'dataset-3314',
          deviceId: 'scout-b',
          deviceDisplayName: 'Blue 1 tablet',
        },
      }));
    },
    onDisconnectCleanupAuthority() {
      record('disconnect-cleanup');
      setState(current => ({ ...current, cleanupAuthority: { state: 'unprovisioned' } }));
    },
    onRotationAcknowledgedChange(rotationAcknowledged) {
      setState(current => ({ ...current, rotationAcknowledged }));
    },
    onRotateJoinCredential() {
      record('rotate-credential');
    },
    onCleanupTargetsTextChange(cleanupTargetsText) {
      setState(current => ({ ...current, cleanupTargetsText }));
    },
    onCleanupReasonChange(cleanupReason) {
      setState(current => ({ ...current, cleanupReason }));
    },
    onCleanupAcknowledgedChange(cleanupAcknowledged) {
      setState(current => ({ ...current, cleanupAcknowledged }));
    },
    onCleanupCanonicalDocuments() {
      record('cleanup', { targets: state.cleanupTargetsText, reason: state.cleanupReason });
    },
    onRevocationTargetDeviceIdChange(revocationTargetDeviceId) {
      setState(current => ({ ...current, revocationTargetDeviceId }));
    },
    onRevocationAcknowledgedChange(revocationAcknowledged) {
      setState(current => ({ ...current, revocationAcknowledged }));
    },
    onRevokeDevice() {
      record('revoke-device', state.revocationTargetDeviceId);
    },
    onGlobalResetConfirmationChange(globalResetConfirmation) {
      setState(current => ({ ...current, globalResetConfirmation }));
    },
    onGlobalResetAndRotate() {
      record('global-reset');
    },
    onSelectedRejoinBatchIdChange(selectedRejoinBatchId) {
      record('select-rejoin-batch', selectedRejoinBatchId);
      setState(current => ({ ...current, selectedRejoinBatchId }));
    },
    onReviewRejoinEntries(decisions) {
      record('review-rejoin-entry', decisions);
    },
    onReconsiderHeldRejoinEntry(entryId) {
      record('reconsider-rejoin-entry', entryId);
    },
    onRecoveryAgentEndpointChange(recoveryAgentEndpoint) {
      setState(current => ({ ...current, recoveryAgentEndpoint }));
    },
    onRecoveryAgentTokenChange(recoveryAgentToken) {
      setState(current => ({ ...current, recoveryAgentToken }));
    },
    onRecoveryAgentNonceChange(recoveryAgentNonce) {
      setState(current => ({ ...current, recoveryAgentNonce }));
    },
    onConnectRecoveryAgent() {
      record('connect-recovery-agent', state.recoveryAgentEndpoint);
      setState(current => ({
        ...current,
        recoveryAgent: {
          state: 'connected',
          endpoint: current.recoveryAgentEndpoint,
          message: 'Team-run recovery agent is ready.',
        },
      }));
    },
    onRefreshRecoveryAgentStatus() {
      record('refresh-recovery-agent');
    },
    onSnapshotLabelChange(snapshotLabel) {
      setState(current => ({ ...current, snapshotLabel }));
    },
    onCreateSnapshot() {
      record('create-snapshot', state.snapshotLabel);
    },
    onDownloadSnapshot(snapshotId) {
      record('download-snapshot', snapshotId);
    },
    onImportSnapshot(file) {
      record('import-snapshot', file.name);
      setState(current => ({
        ...current,
        importedSnapshot: {
          snapshotId: 'imported-snapshot',
          fileName: file.name,
          datasetId: 'dataset-3314',
          datasetName: 'Mechanical Mustangs 2026',
          createdAt: 1_700_000_000_400,
          documentCount: 39,
        },
      }));
    },
    onRestoreConfirmationChange(restoreConfirmation) {
      setState(current => ({ ...current, restoreConfirmation }));
    },
    onRestoreReasonChange(restoreReason) {
      setState(current => ({ ...current, restoreReason }));
    },
    onEmergencyRestoreAcknowledgedChange(emergencyRestoreAcknowledged) {
      setState(current => ({ ...current, emergencyRestoreAcknowledged }));
    },
    onRestoreImportedSnapshot() {
      record('restore-snapshot', {
        confirmation: state.restoreConfirmation,
        reason: state.restoreReason,
        emergencyAcknowledged: state.emergencyRestoreAcknowledged,
      });
      if (!state.emergencyRestoreRequired) {
        setState(current => ({
          ...current,
          emergencyRestoreRequired: true,
          emergencyRestoreAcknowledged: false,
          emergencyRestoreFailureMessage: 'Automatic safety snapshot could not be created.',
        }));
      }
    },
  };

  return <OperatorDatasetWorkspace state={state} actions={actions} />;
}

let clearCreatedAccessArtifact: (() => void) | undefined;

function AccessHarness() {
  const [state, setState] = useState<UtilitiesAccessBootstrapState>({
    authReady: true,
    session: {
      uid: 'operator-one',
      displayName: 'Ada Operator',
      email: 'ada@example.test',
    },
    authEmulatorEnabled: true,
    email: 'operator@maneuver.local',
    password: '',
    authBusy: false,
    datasetDisplayName: 'Team dataset',
    teamNumber: '',
    season: '2026',
    recommendedEventKeys: '',
    datasetBusy: false,
    created: null,
    workspaceKey: 0,
  });
  clearCreatedAccessArtifact = () =>
    setState(current => ({
      ...current,
      created: null,
      status: 'Global reset acknowledged. Stale Utilities access artifacts were cleared.',
    }));
  const actions: UtilitiesAccessBootstrapActions = {
    onEmailChange(email) {
      setState(current => ({ ...current, email }));
    },
    onPasswordChange(password) {
      setState(current => ({ ...current, password }));
    },
    onSignInWithGoogle() {
      record('access-google-sign-in');
    },
    onSignInWithEmailPassword() {
      record('access-email-sign-in');
    },
    onCreateEmulatorOperator() {
      record('access-email-create');
    },
    onSignOut() {
      record('access-sign-out');
    },
    onDatasetDisplayNameChange(datasetDisplayName) {
      setState(current => ({ ...current, datasetDisplayName }));
    },
    onTeamNumberChange(teamNumber) {
      setState(current => ({ ...current, teamNumber }));
    },
    onSeasonChange(season) {
      setState(current => ({ ...current, season }));
    },
    onRecommendedEventKeysChange(recommendedEventKeys) {
      setState(current => ({ ...current, recommendedEventKeys }));
    },
    onCreateDataset() {
      record('access-create-dataset', {
        displayName: state.datasetDisplayName,
        teamNumber: state.teamNumber,
        season: state.season,
        recommendedEventKeys: state.recommendedEventKeys,
      });
      setState(current => ({
        ...current,
        created: {
          dataset: {
            datasetId: 'dataset-created',
            displayName: current.datasetDisplayName,
          },
          joinArtifact: {
            credentialId: 'join-created',
            json: JSON.stringify({
              datasetId: 'dataset-created',
              credentialId: 'join-created',
              credentialSecret: 'creation-only-secret',
            }),
          },
        },
      }));
    },
    onCopyCreatedJoinArtifact() {
      record('access-copy-created-artifact');
    },
    onDownloadCreatedJoinArtifact() {
      record('access-download-created-artifact');
    },
    onGlobalResetAcknowledged(input) {
      record('access-global-reset', input);
      setState(current => ({
        ...current,
        created: current.created?.dataset.datasetId === input.datasetId ? null : current.created,
      }));
    },
  };

  return <UtilitiesAccessBootstrapPanel state={state} actions={actions} />;
}

const user = userEvent.setup({ document: window.document });
const workspaceView = render(<Harness />);

const datasetSelect = screen.getByLabelText('Owned Team dataset');
await user.selectOptions(datasetSelect, 'dataset-9999');
await user.click(screen.getByRole('button', { name: 'Reopen selected Team dataset' }));
await user.click(screen.getByRole('button', { name: 'Refresh dataset health' }));
assert.ok(screen.getByText('42'), 'the operator can inspect current dataset health');

assert.ok(
  screen.getByRole('img', { name: 'Current join artifact QR code' }),
  'the active join artifact has a scannable QR representation'
);
assert.ok(
  screen.getByRole('img', { name: 'Replacement join artifact QR code' }),
  'a rotated credential has a distinct replacement QR representation'
);
await user.click(screen.getByRole('button', { name: 'Copy current join artifact' }));
await user.click(screen.getByRole('button', { name: 'Download replacement join artifact' }));

const createCleanupArtifactButton = screen.getByRole('button', {
  name: 'Create targeted cleanup artifact',
}) as HTMLButtonElement;
assert.equal(
  createCleanupArtifactButton.disabled,
  true,
  'cleanup provisioning starts device-targeted'
);
await user.selectOptions(screen.getByLabelText('Joined device to provision'), 'scout-b');
assert.equal(createCleanupArtifactButton.disabled, false);
await user.click(createCleanupArtifactButton);
await screen.findByText('Cleanup secret is visible only in this session');
await user.click(screen.getByRole('button', { name: 'Copy cleanup artifact' }));
await user.click(screen.getByRole('button', { name: 'Download cleanup artifact' }));
await user.type(
  screen.getByLabelText('Cleanup provisioning artifact for this joined browser'),
  'transferred cleanup artifact'
);
await user.click(screen.getByRole('button', { name: 'Provision this joined browser' }));
await screen.findByText('Cleanup authority active');

const rotateButton = screen.getByRole('button', {
  name: 'Issue replacement join artifact for Mechanical Mustangs 2026',
}) as HTMLButtonElement;
assert.equal(rotateButton.disabled, true, 'credential rotation starts behind acknowledgement');
await user.click(screen.getByLabelText(/may invalidate a previously distributed join artifact/i));
assert.equal(rotateButton.disabled, false);
await user.click(rotateButton);

const cleanupButton = screen.getByRole('button', {
  name: 'Delete canonical documents from Mechanical Mustangs 2026',
}) as HTMLButtonElement;
assert.equal(cleanupButton.disabled, true, 'canonical cleanup starts behind explicit inputs');
await user.type(
  screen.getByLabelText('Canonical document targets'),
  'match-scouting-entry|2026miket::qm1::3314::red'
);
await user.type(screen.getByLabelText('Cleanup reason'), 'Duplicate scouting record');
assert.equal(cleanupButton.disabled, true, 'a reason alone cannot bypass cleanup acknowledgement');
await user.click(
  screen.getByLabelText(/I understand this cleanup is replicated to every joined device/i)
);
assert.equal(cleanupButton.disabled, false);
await user.click(cleanupButton);

const revokeButton = screen.getByRole('button', {
  name: 'Revoke selected device from Mechanical Mustangs 2026',
}) as HTMLButtonElement;
await user.selectOptions(screen.getByLabelText('Joined device to revoke'), 'scout-b');
assert.equal(revokeButton.disabled, true, 'device selection alone cannot bypass acknowledgement');
await user.click(
  screen.getByLabelText(/I understand this device will lose Remote sync access immediately/i)
);
assert.equal(revokeButton.disabled, false);
await user.click(revokeButton);

const globalResetButton = screen.getByRole('button', {
  name: 'Globally reset Mechanical Mustangs 2026 and require every device to rejoin',
}) as HTMLButtonElement;
const globalResetConfirmation = screen.getByLabelText(
  'Type dataset name to authorize global reset'
) as HTMLInputElement;
assert.equal(
  globalResetButton.disabled,
  true,
  'global reset remains unavailable before the local Recovery agent is connected'
);
assert.equal(globalResetConfirmation.disabled, true);

await user.selectOptions(screen.getByLabelText('Pending rejoin recovery batch'), 'rejoin-b');
await user.click(
  screen.getByRole('button', {
    name: 'Approve submitted recovery entry 2026miket::qm1::3314::red',
  })
);
await user.click(
  screen.getByRole('button', { name: 'Hold recovery entry 2026miket::qm1::3314::red' })
);
await user.click(
  screen.getByRole('button', {
    name: 'Reconsider held recovery entry 2026miket::qm2::3314::red',
  })
);

const recoveryAgentToken = screen.getByLabelText(
  'Local recovery agent bearer token'
) as HTMLInputElement;
assert.equal(recoveryAgentToken.type, 'password', 'the recovery-agent token is masked');
const recoveryAgentNonce = screen.getByLabelText('Local recovery agent nonce') as HTMLInputElement;
assert.equal(recoveryAgentNonce.type, 'password', 'the recovery-agent nonce is masked');
const connectRecoveryAgentButton = screen.getByRole('button', {
  name: 'Connect to local recovery agent',
}) as HTMLButtonElement;
assert.equal(connectRecoveryAgentButton.disabled, true);
await user.type(screen.getByLabelText('Local recovery agent endpoint'), 'http://127.0.0.1:43114');
await user.type(recoveryAgentToken, 'one-time-secret');
await user.type(recoveryAgentNonce, 'one-time-nonce');
assert.equal(connectRecoveryAgentButton.disabled, false);
await user.click(connectRecoveryAgentButton);
assert.equal(
  screen.queryByText('one-time-secret'),
  null,
  'the recovery-agent token is never echoed into operator status'
);
assert.equal(
  screen.queryByText('one-time-nonce'),
  null,
  'the recovery-agent nonce is never echoed into operator status'
);
assert.equal(globalResetConfirmation.disabled, false);
await user.type(globalResetConfirmation, 'Mechanical Mustangs');
assert.equal(
  globalResetButton.disabled,
  true,
  'partial dataset names cannot authorize global reset'
);
await user.clear(globalResetConfirmation);
await user.type(globalResetConfirmation, 'Mechanical Mustangs 2026');
assert.equal(globalResetButton.disabled, false);
await user.click(globalResetButton);
await user.click(screen.getByRole('button', { name: 'Check local recovery agent' }));
const createSnapshotButton = screen.getByRole('button', {
  name: 'Create recovery snapshot labeled unnamed',
}) as HTMLButtonElement;
assert.equal(createSnapshotButton.disabled, true, 'snapshots require an operator-visible label');
await user.type(screen.getByLabelText('Snapshot label'), 'Before qualification 12 cleanup');
await user.click(
  screen.getByRole('button', {
    name: 'Create recovery snapshot labeled Before qualification 12 cleanup',
  })
);
await user.click(
  screen.getByRole('button', { name: 'Download recovery snapshot Before qualification 12 cleanup' })
);

const snapshotFile = new File(['{}'], 'portable-recovery.json', { type: 'application/json' });
await user.upload(screen.getByLabelText('Portable recovery snapshot file'), snapshotFile);
await screen.findByText('Restore replaces canonical dataset state');
const restoreButton = screen.getByRole('button', {
  name: 'Restore imported snapshot into Mechanical Mustangs 2026',
}) as HTMLButtonElement;
const restoreConfirmation = screen.getByLabelText('Type dataset name to authorize restore');
const restoreReason = screen.getByLabelText('Restore reason');
await user.type(restoreConfirmation, 'Wrong dataset');
assert.equal(restoreButton.disabled, true, 'a mismatched name cannot authorize restore');
await user.clear(restoreConfirmation);
await user.type(restoreConfirmation, 'Mechanical Mustangs 2026');
assert.equal(
  restoreButton.disabled,
  true,
  'typed confirmation alone cannot omit restore attribution'
);
await user.type(restoreReason, 'Rollback corrupted scouting imports');
assert.equal(restoreButton.disabled, false);
await user.click(restoreButton);

await screen.findByText('Automatic safety snapshot failed');
const blockedEmergencyRetry = screen.getByRole('button', {
  name: 'Restore imported snapshot into Mechanical Mustangs 2026',
}) as HTMLButtonElement;
assert.equal(
  blockedEmergencyRetry.disabled,
  true,
  'the agent-reported emergency path requires a second acknowledgement'
);
await user.click(screen.getByLabelText(/could not create its automatic safety snapshot/i));
const emergencyRestoreButton = screen.getByRole('button', {
  name: 'Restore imported snapshot into Mechanical Mustangs 2026 with emergency override',
}) as HTMLButtonElement;
assert.equal(
  emergencyRestoreButton.disabled,
  false,
  'the agent-requested emergency retry is usable'
);
await user.click(emergencyRestoreButton);

await waitFor(() => assert.equal(events.length, 25));
assert.deepEqual(events, [
  { type: 'select-dataset', payload: 'dataset-9999' },
  { type: 'reopen-dataset', payload: 'dataset-9999' },
  { type: 'refresh-health', payload: undefined },
  { type: 'copy-artifact', payload: 'current' },
  { type: 'download-artifact', payload: 'replacement' },
  { type: 'select-cleanup-device', payload: 'scout-b' },
  { type: 'create-cleanup-artifact', payload: 'scout-b' },
  { type: 'copy-cleanup-artifact', payload: undefined },
  { type: 'download-cleanup-artifact', payload: undefined },
  { type: 'provision-cleanup', payload: undefined },
  { type: 'rotate-credential', payload: undefined },
  {
    type: 'cleanup',
    payload: {
      targets: 'match-scouting-entry|2026miket::qm1::3314::red',
      reason: 'Duplicate scouting record',
    },
  },
  { type: 'revoke-device', payload: 'scout-b' },
  { type: 'select-rejoin-batch', payload: 'rejoin-b' },
  {
    type: 'review-rejoin-entry',
    payload: [{ entryId: 'entry-conflict', action: 'approve', resolution: 'use-submitted' }],
  },
  {
    type: 'review-rejoin-entry',
    payload: [{ entryId: 'entry-conflict', action: 'hold' }],
  },
  { type: 'reconsider-rejoin-entry', payload: 'entry-held' },
  { type: 'connect-recovery-agent', payload: 'http://127.0.0.1:43114' },
  { type: 'global-reset', payload: undefined },
  { type: 'refresh-recovery-agent', payload: undefined },
  { type: 'create-snapshot', payload: 'Before qualification 12 cleanup' },
  { type: 'download-snapshot', payload: 'snapshot-1' },
  { type: 'import-snapshot', payload: 'portable-recovery.json' },
  {
    type: 'restore-snapshot',
    payload: {
      confirmation: 'Mechanical Mustangs 2026',
      reason: 'Rollback corrupted scouting imports',
      emergencyAcknowledged: false,
    },
  },
  {
    type: 'restore-snapshot',
    payload: {
      confirmation: 'Mechanical Mustangs 2026',
      reason: 'Rollback corrupted scouting imports',
      emergencyAcknowledged: true,
    },
  },
]);

workspaceView.unmount();
events.length = 0;
const batchPreview = {
  ...initialState.rejoinPreview!,
  entries: [
    ...initialState.rejoinPreview!.entries,
    ...['clean-a', 'clean-b'].map(entryId => ({
      entryId,
      documentId: entryId,
      documentType: 'scout-profile',
      entryStatus: 'pending' as const,
      previewStatus: 'smart-merge' as const,
      submittedPayload: { name: entryId },
    })),
  ],
};
const batchActions = {
  onSelectedRejoinBatchIdChange() {},
  onReviewRejoinEntries: (decisions: unknown) => record('batch-review', decisions),
  onReconsiderHeldRejoinEntry() {},
};
const batchState = {
  ...initialState,
  cleanupAuthority: {
    state: 'ready' as const,
    datasetId: 'dataset-3314',
    deviceId: 'test-reviewer',
    deviceDisplayName: 'Test reviewer',
  },
};
const batchView = render(
  <OperatorRejoinRecoveryPanel
    state={{ ...batchState, rejoinPreview: batchPreview }}
    actions={batchActions}
  />
);
await user.click(screen.getByRole('button', { name: 'Select pending entries' }));
assert.equal(
  (screen.getByRole('button', { name: 'Approve selected smart merges' }) as HTMLButtonElement)
    .disabled,
  true,
  'batch approval cannot implicitly resolve a selected manual conflict'
);
await user.click(screen.getByRole('button', { name: 'Hold selected entries' }));
assert.deepEqual(
  events.pop()?.payload,
  [
    { entryId: 'entry-conflict', action: 'hold' },
    { entryId: 'clean-a', action: 'hold' },
    { entryId: 'clean-b', action: 'hold' },
  ],
  'one batch hold covers the selected pending subset, excluding previously held entries'
);
await user.click(
  screen.getByRole('checkbox', { name: 'Select recovery entry 2026miket::qm1::3314::red' })
);
await user.click(screen.getByRole('button', { name: 'Approve selected smart merges' }));
assert.deepEqual(
  events.pop()?.payload,
  [
    { entryId: 'clean-a', action: 'approve', resolution: 'smart-merge' },
    { entryId: 'clean-b', action: 'approve', resolution: 'smart-merge' },
  ],
  'partial batch approval submits both selected clean entries together'
);
batchView.rerender(
  <OperatorRejoinRecoveryPanel
    state={{ ...batchState, rejoinPreview: { ...batchPreview, batchId: 'another-batch' } }}
    actions={batchActions}
  />
);
assert.equal(
  (screen.getByRole('button', { name: 'Hold selected entries' }) as HTMLButtonElement).disabled,
  true,
  'switching batches discards the previous batch selection'
);
batchView.unmount();
events.length = 0;
const accessView = render(<AccessHarness />);
const datasetName = screen.getByLabelText('Dataset name');
await user.clear(datasetName);
await user.type(datasetName, 'Mechanical Mustangs 2026');
await user.type(screen.getByLabelText('Team number'), '3314');
await user.clear(screen.getByLabelText('Season'));
await user.type(screen.getByLabelText('Season'), '2026');
await user.type(screen.getByLabelText('Recommended Event keys'), '2026miket, 2026oncmp');
await user.click(screen.getByRole('button', { name: 'Create dataset and access credentials' }));
const createdArtifact = screen.getByLabelText(
  'New Team dataset join artifact JSON'
) as HTMLTextAreaElement;
assert.match(createdArtifact.value, /creation-only-secret/);
assert.ok(
  screen.getByRole('img', { name: 'New Team dataset join artifact QR code' }),
  'the controller-owned creation artifact is rendered as a QR code'
);
await user.click(screen.getByRole('button', { name: 'Copy join artifact' }));
await user.click(screen.getByRole('button', { name: 'Download join artifact' }));
act(() => clearCreatedAccessArtifact?.());
await waitFor(() =>
  assert.equal(
    screen.queryByLabelText('New Team dataset join artifact JSON'),
    null,
    'clearing controller state removes the creation-card secret from the interactive view'
  )
);
assert.deepEqual(events, [
  {
    type: 'access-create-dataset',
    payload: {
      displayName: 'Mechanical Mustangs 2026',
      teamNumber: '3314',
      season: '2026',
      recommendedEventKeys: '2026miket, 2026oncmp',
    },
  },
  { type: 'access-copy-created-artifact', payload: undefined },
  { type: 'access-download-created-artifact', payload: undefined },
]);
accessView.unmount();

console.log('Utilities operator workspace interactive contract passed.');
