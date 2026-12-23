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

function Harness({ owner = false, scoutSpace }: { owner?: boolean; scoutSpace?: string }) {
  const [state, setState] = useState<OperatorDatasetWorkspaceState>(
    owner
      ? {
          ...initialState,
          cleanupAuthority: { state: 'ready', datasetId: 'dataset-3314', deviceId: 'team-owner' },
        }
      : initialState
  );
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
    listCleanupRecords: owner
      ? async datasetId =>
          Array.from({ length: 6 }, (_, i) => ({
            datasetId,
            documentType: 'match-scouting-entry' as const,
            documentId: 'opaque-' + i,
            updatedAt: 100 + i,
            updatedByDeviceId: 'scout-a',
            tombstone: false,
            revision: 1,
            scopeKey: '2026test',
            payload: {
              teamNumber: 3314,
              matchNumber: 10 + i,
              scoutName: 'Avery',
              allianceColor: 'blue',
            },
          }))
      : undefined,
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
    onSetDeviceAccess: owner
      ? (deviceId, enabled, hours) => {
          record('permission', { deviceId, enabled, hours });
          setState(current => ({
            ...current,
            joinedDevices: current.joinedDevices.map(device =>
              device.deviceId === deviceId
                ? { ...device, management: enabled ? {} : undefined }
                : device
            ),
          }));
        }
      : undefined,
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

  return (
    <OperatorDatasetWorkspace
      localScout={scoutSpace ? { datasetId: scoutSpace, deviceId: 'scout-a' } : undefined}
      state={state}
      actions={actions}
    />
  );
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
    datasetDisplayName: 'Team scouting',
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
      status: 'Everyone needs to join again. Share the new invite with your team.',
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
    onInviteReplaced(datasetId) {
      record('invite-replaced', datasetId);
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

async function chooseOption(label: string, name: RegExp) {
  await user.click(screen.getByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name }));
}
assert.equal(
  screen.getByRole('link', { name: 'Show invite details' }).getAttribute('href'),
  '#scout-invite'
);
await chooseOption('Team space', /Practice dataset/);
await user.click(screen.getByRole('button', { name: 'Open team space' }));
await user.click(screen.getByRole('button', { name: 'Refresh status' }));
assert.ok(screen.getByText('42'), 'the operator can inspect current dataset health');

assert.ok(
  screen.getByRole('img', { name: 'Current invite QR code' }),
  'the active join artifact has a scannable QR representation'
);
assert.ok(
  screen.getByRole('img', { name: 'New invite QR code' }),
  'a rotated credential has a distinct replacement QR representation'
);
await user.click(screen.getByRole('button', { name: 'Copy current invite' }));
await user.click(screen.getByRole('button', { name: 'Download replacement invite' }));

await user.click(screen.getByRole('button', { name: 'Delete records or disconnect devices' }));
assert.equal(screen.queryByLabelText('Records to delete'), null);
assert.equal(screen.queryByLabelText('Device to disconnect'), null);
await user.click(screen.getByRole('button', { name: 'Open device permissions' }));
const permissions = screen.getByRole('button', { name: 'Device permissions' });
assert.equal(permissions.getAttribute('aria-expanded'), 'true');
assert.equal(document.activeElement, permissions);
const createCleanupArtifactButton = screen.getByRole('button', {
  name: 'Make permission code',
}) as HTMLButtonElement;
assert.equal(
  createCleanupArtifactButton.disabled,
  true,
  'cleanup provisioning starts device-targeted'
);
await chooseOption('Device to give permission to', /Blue 1 tablet/);
assert.equal(createCleanupArtifactButton.disabled, false);
await user.click(createCleanupArtifactButton);
await screen.findByText('Keep this code private');
await user.click(screen.getByRole('button', { name: 'Copy permission code' }));
await user.click(screen.getByRole('button', { name: 'Download permission code' }));
await user.type(
  screen.getByLabelText('Permission code for this browser'),
  'transferred cleanup artifact'
);
await user.click(screen.getByRole('button', { name: 'Allow this browser to manage data' }));
await screen.findByText('This device can manage team data');
assert.equal(screen.queryByRole('button', { name: 'Open device permissions' }), null);

const rotateButton = screen.getByRole('button', {
  name: 'Make a new invite for Mechanical Mustangs 2026',
}) as HTMLButtonElement;
assert.equal(rotateButton.disabled, true, 'credential rotation starts behind acknowledgement');
await user.click(screen.getByLabelText(/the old invite will stop working/i));
assert.equal(rotateButton.disabled, false);
await user.click(rotateButton);

const cleanupButton = screen.getByRole('button', {
  name: 'Delete shared records from Mechanical Mustangs 2026',
}) as HTMLButtonElement;
assert.equal(cleanupButton.disabled, true, 'canonical cleanup starts behind explicit inputs');
await user.type(
  screen.getByLabelText('Records to delete'),
  'match-scouting-entry|2026miket::qm1::3314::red'
);
await user.type(screen.getByLabelText('Reason for deleting'), 'Duplicate scouting record');
assert.equal(cleanupButton.disabled, true, 'a reason alone cannot bypass cleanup acknowledgement');
await user.click(screen.getByLabelText(/I understand this deletes the records for everyone/i));
assert.equal(cleanupButton.disabled, false);
await user.click(cleanupButton);

const revokeButton = screen.getByRole('button', {
  name: 'Disconnect selected device from Mechanical Mustangs 2026',
}) as HTMLButtonElement;
await chooseOption('Device to disconnect', /Blue 1 tablet/);
assert.equal(revokeButton.disabled, true, 'device selection alone cannot bypass acknowledgement');
await user.click(
  screen.getByLabelText(/I understand this device will lose Remote sync access immediately/i)
);
assert.equal(revokeButton.disabled, false);
await user.click(revokeButton);

const globalResetButton = screen.getByRole('button', {
  name: 'Disconnect all devices from Mechanical Mustangs 2026 and require every device to rejoin',
}) as HTMLButtonElement;
const globalResetConfirmation = screen.getByLabelText(
  'Type the team space name to disconnect everyone'
) as HTMLInputElement;
assert.equal(
  globalResetButton.disabled,
  true,
  'global reset remains unavailable before the local Recovery agent is connected'
);
assert.equal(globalResetConfirmation.disabled, true);
await user.click(screen.getByRole('button', { name: 'Open backup tool settings' }));
const backupPanel = screen.getByRole('button', { name: 'Back up or restore team data' });
assert.equal(backupPanel.getAttribute('aria-expanded'), 'true');
assert.equal(document.activeElement, backupPanel);

await chooseOption('Work to review', /Backup tablet/);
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

const recoveryAgentToken = screen.getByLabelText('Access key (bearer token)') as HTMLInputElement;
assert.equal(recoveryAgentToken.type, 'password', 'the recovery-agent token is masked');
const recoveryAgentNonce = screen.getByLabelText('Connection code (nonce)') as HTMLInputElement;
assert.equal(recoveryAgentNonce.type, 'password', 'the recovery-agent nonce is masked');
const connectRecoveryAgentButton = screen.getByRole('button', {
  name: 'Connect to backup tool',
}) as HTMLButtonElement;
assert.equal(connectRecoveryAgentButton.disabled, true);
await user.type(screen.getByLabelText('Server address (endpoint)'), 'http://127.0.0.1:43114');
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
await user.click(screen.getByRole('button', { name: 'Check connection' }));
const createSnapshotButton = screen.getByRole('button', {
  name: 'Create backup named unnamed',
}) as HTMLButtonElement;
assert.equal(createSnapshotButton.disabled, true, 'snapshots require an operator-visible label');
await user.type(screen.getByLabelText('Backup name'), 'Before qualification 12 cleanup');
await user.click(
  screen.getByRole('button', {
    name: 'Create backup named Before qualification 12 cleanup',
  })
);
await user.click(
  screen.getByRole('button', { name: 'Download backup Before qualification 12 cleanup' })
);

const snapshotFile = new File(['{}'], 'portable-recovery.json', { type: 'application/json' });
await user.upload(screen.getByLabelText('Backup file'), snapshotFile);
await screen.findByRole('heading', { name: 'Restore backup?' });
const restoreButton = screen.getByRole('button', {
  name: 'Restore backup into Mechanical Mustangs 2026',
}) as HTMLButtonElement;
const restoreConfirmation = screen.getByLabelText('Type the team space name to restore');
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

await screen.findByText('We couldn’t back up the current records');
const blockedEmergencyRetry = screen.getByRole('button', {
  name: 'Restore backup into Mechanical Mustangs 2026',
}) as HTMLButtonElement;
assert.equal(
  blockedEmergencyRetry.disabled,
  true,
  'the agent-reported emergency path requires a second acknowledgement'
);
await user.click(screen.getByLabelText(/there’s no new backup/i));
const emergencyRestoreButton = screen.getByRole('button', {
  name: 'Restore backup into Mechanical Mustangs 2026 without a new backup',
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
const ownerView = render(<Harness owner scoutSpace="different-space" />);
await user.click(screen.getByRole('button', { name: 'Delete records or disconnect devices' }));
assert.equal(screen.queryByRole('button', { name: 'Open backup tool settings' }), null);
const ownerConfirmation = screen.getByLabelText(
  'Type the team space name to disconnect everyone'
) as HTMLInputElement;
const ownerReset = screen.getByRole('button', {
  name: /Disconnect all devices from/,
}) as HTMLButtonElement;
assert.equal(ownerConfirmation.disabled, false);
await user.type(ownerConfirmation, 'Mechanical Mustangs');
assert.equal(ownerReset.disabled, true);
await user.type(ownerConfirmation, ' 2026');
assert.equal(ownerReset.disabled, false);
await user.clear(ownerConfirmation);
await user.click(screen.getByRole('button', { name: 'Browse records' }));
const recordSearch = await screen.findByLabelText('Search team records');
await user.type(recordSearch, '3314 avery 2026test 14');
await user.click(screen.getByRole('checkbox', { name: /Team 3314.*Match 14/ }));
await user.clear(recordSearch);
assert.ok(screen.getByText('Selected for deletion (1)'));
await user.type(screen.getByLabelText('Reason for deleting'), 'Duplicate report');
await user.click(screen.getByLabelText(/I understand this deletes/));
await user.click(
  screen.getByRole('button', { name: 'Delete shared records from Mechanical Mustangs 2026' })
);
assert.deepEqual(events.pop()?.payload, {
  targets: 'match-scouting-entry|opaque-4',
  reason: 'Duplicate report',
});
for (const n of [10, 11, 12, 13])
  await user.click(screen.getByRole('checkbox', { name: new RegExp('Team 3314.*Match ' + n) }));
await user.click(screen.getByRole('checkbox', { name: /Team 3314.*Match 15/ }));
assert.ok(screen.getByText('Selected for deletion (6)'));
await user.click(screen.getByRole('button', { name: 'Device permissions' }));
assert.equal(screen.queryByText('Make permission code'), null);
assert.equal(screen.queryByText('Allow managing data'), null);
assert.ok(screen.getByText('Scouting only (2)'));
assert.equal(screen.queryByText('This device'), null);
ownerView.rerender(<Harness owner scoutSpace="dataset-3314" />);
assert.ok(screen.getByText('This device'));
await chooseOption('Device to disconnect', /Red 1 tablet.*This device/);
assert.ok(screen.getByText(/You’re disconnecting this device/));
await chooseOption('Device to disconnect', /Blue 1 tablet/);
assert.equal(screen.queryByText(/You’re disconnecting this device/), null);
await chooseOption('Device to manage', /Blue 1 tablet/);
await user.click(screen.getByRole('button', { name: 'Allow managing data' }));
assert.equal(screen.queryByText(/even after you sign out as owner/), null);
await user.click(screen.getByRole('button', { name: /Red 1 tablet/ }));
assert.equal(screen.queryByText('Confirm access'), null);
assert.ok(screen.getByText('Device ID scout-a'));
await user.click(screen.getByRole('button', { name: 'Allow managing data' }));
assert.equal(screen.queryByText('Remove permission'), null);
assert.ok(screen.getByText(/even after you sign out as owner/));
await chooseOption('Permission duration', /24 hours/);
await user.click(screen.getByRole('button', { name: 'Confirm access' }));
assert.deepEqual(events.pop()?.payload, { deviceId: 'scout-a', enabled: true, hours: 24 });
assert.ok(screen.getByText('Can manage data (1)'));
await user.click(screen.getByRole('button', { name: 'Remove permission' }));
assert.ok(screen.getByText('Can manage data (0)'));
assert.equal(screen.getAllByRole('button', { name: 'Allow managing data' }).length, 1);
ownerView.unmount();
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
  (screen.getByRole('button', { name: 'Combine selected entries' }) as HTMLButtonElement).disabled,
  true,
  'batch approval cannot implicitly resolve a selected manual conflict'
);
await user.click(screen.getByRole('button', { name: 'Save selected entries for later' }));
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
await user.click(screen.getByRole('button', { name: 'Combine selected entries' }));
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
  (screen.getByRole('button', { name: 'Save selected entries for later' }) as HTMLButtonElement)
    .disabled,
  true,
  'switching batches discards the previous batch selection'
);
batchView.unmount();
events.length = 0;
const accessView = render(<AccessHarness />);
const datasetName = screen.getByLabelText('Team space name');
await user.clear(datasetName);
await user.type(datasetName, 'Mechanical Mustangs 2026');
await user.type(screen.getByLabelText('Team number'), '3314');
await user.clear(screen.getByLabelText('Season'));
await user.type(screen.getByLabelText('Season'), '2026');
await user.type(screen.getByLabelText('Event codes'), '2026miket, 2026oncmp');
await user.click(screen.getByRole('button', { name: 'Create space and get QR code' }));
const createdArtifact = screen.getByLabelText('Invite text for scouts') as HTMLTextAreaElement;
assert.match(createdArtifact.value, /creation-only-secret/);
assert.ok(
  screen.getByRole('img', { name: 'QR code for scouts to join' }),
  'the controller-owned creation artifact is rendered as a QR code'
);
await user.click(screen.getByRole('button', { name: 'Copy invite' }));
await user.click(screen.getByRole('button', { name: 'Download invite' }));
act(() => clearCreatedAccessArtifact?.());
await waitFor(() =>
  assert.equal(
    screen.queryByLabelText('Invite text for scouts'),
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
