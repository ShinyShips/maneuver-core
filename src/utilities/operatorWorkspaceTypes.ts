import type { CleanupProgress } from '@/core/sync/parseCanonicalCleanupTargets';
import type { LoadCleanupRecords } from '@/core/sync/types';
export interface OwnedTeamDatasetSummary {
  datasetId: string;
  displayName: string;
  teamNumber?: number;
  season?: number;
}

export interface ActiveTeamDatasetSummary {
  datasetId: string;
  displayName: string;
}

export interface OperatorDatasetHealth {
  state: 'idle' | 'loading' | 'available' | 'unavailable';
  documentCount?: number;
  joinedDeviceCount?: number;
  currentCursor?: number;
  checkedAt?: number;
  message?: string;
}

export interface OperatorJoinArtifact {
  credentialId: string;
  json: string;
  createdAt?: number;
}

export interface OperatorCleanupProvisioningArtifact {
  credentialId: string;
  provisionedDeviceId: string;
  json: string;
  createdAt?: number;
}

export interface OperatorCleanupAuthorityState {
  state: 'unprovisioned' | 'ready' | 'disconnecting' | 'disconnect-failed';
  datasetId?: string;
  deviceId?: string;
  deviceDisplayName?: string;
  expiresAt?: number;
  message?: string;
}

export interface OperatorJoinedDevice {
  isThisDevice?: boolean;
  management?: { expiresAt?: number };
  deviceId: string;
  displayName: string;
  joinedAt?: number;
}

export interface OperatorRejoinBatchSummary {
  batchId: string;
  submittedAt: number;
  submittedByDisplayName: string;
  entryCount: number;
  status: 'pending' | 'partially-reviewed' | 'completed';
}

export interface OperatorRejoinPreviewEntry {
  entryId: string;
  documentId: string;
  documentType: string;
  entryStatus: 'pending' | 'imported' | 'held';
  previewStatus: 'smart-merge' | 'manual-conflict' | 'no-change';
  conflictReason?: string;
  canonicalPayload?: unknown;
  submittedPayload: unknown;
}

export interface OperatorRejoinPreview {
  batchId: string;
  submittedByDisplayName: string;
  revokedDeviceDisplayName: string;
  entries: OperatorRejoinPreviewEntry[];
}

export interface LocalRecoveryAgentStatus {
  state: 'checking' | 'connected' | 'disconnected';
  endpoint?: string;
  message?: string;
}

export interface OperatorSnapshotSummary {
  snapshotId: string;
  label: string;
  createdAt: number;
  documentCount: number;
}

export interface ImportedOperatorSnapshot {
  snapshotId: string;
  fileName: string;
  datasetId: string;
  datasetName: string;
  createdAt: number;
  documentCount: number;
}

export interface OperatorDatasetWorkspaceState {
  ownedDatasets: OwnedTeamDatasetSummary[];
  selectedOwnedDatasetId: string;
  activeDataset: ActiveTeamDatasetSummary | null;
  health: OperatorDatasetHealth;
  currentJoinArtifact: OperatorJoinArtifact | null;
  replacementJoinArtifact: OperatorJoinArtifact | null;
  cleanupProvisioningArtifact: OperatorCleanupProvisioningArtifact | null;
  cleanupProvisioningTargetDeviceId: string;
  cleanupProvisioningArtifactJson: string;
  cleanupAuthority: OperatorCleanupAuthorityState;
  rotationAcknowledged: boolean;
  cleanupProgress?: CleanupProgress;
  cleanupTargetsText: string;
  cleanupReason: string;
  cleanupAcknowledged: boolean;
  joinedDevices: OperatorJoinedDevice[];
  revocationTargetDeviceId: string;
  revocationAcknowledged: boolean;
  globalResetConfirmation: string;
  rejoinBatches: OperatorRejoinBatchSummary[];
  selectedRejoinBatchId: string;
  rejoinPreview: OperatorRejoinPreview | null;
  recoveryAgent: LocalRecoveryAgentStatus;
  recoveryAgentEndpoint: string;
  recoveryAgentToken: string;
  recoveryAgentNonce: string;
  snapshotLabel: string;
  snapshots: OperatorSnapshotSummary[];
  importedSnapshot: ImportedOperatorSnapshot | null;
  restoreConfirmation: string;
  restoreReason: string;
  emergencyRestoreRequired: boolean;
  emergencyRestoreAcknowledged: boolean;
  emergencyRestoreFailureMessage?: string;
  busyAction?: string;
  status?: string;
  error?: string;
}

export interface OperatorRecoveryDecision {
  entryId: string;
  action: 'approve' | 'hold';
  resolution?: 'smart-merge' | 'use-submitted';
}

export interface OperatorDatasetWorkspaceActions {
  onSelectedOwnedDatasetIdChange(datasetId: string): void;
  onReopenDataset(): void;
  onRefreshHealth(): void;
  onCopyJoinArtifact(kind: 'current' | 'replacement'): void;
  onDownloadJoinArtifact(kind: 'current' | 'replacement'): void;
  onCleanupProvisioningTargetDeviceIdChange(deviceId: string): void;
  onCreateCleanupProvisioningArtifact(): void;
  onCopyCleanupProvisioningArtifact(): void;
  onDownloadCleanupProvisioningArtifact(): void;
  onCleanupProvisioningArtifactJsonChange(value: string): void;
  onProvisionCleanupAuthority(): void;
  onDisconnectCleanupAuthority(): void;
  onRotationAcknowledgedChange(acknowledged: boolean): void;
  onRotateJoinCredential(): void;
  listCleanupRecords?: LoadCleanupRecords;
  onCleanupTargetsTextChange(value: string): void;
  onCleanupReasonChange(value: string): void;
  onCleanupAcknowledgedChange(acknowledged: boolean): void;
  onCleanupCanonicalDocuments(): void;
  onRevocationTargetDeviceIdChange(deviceId: string): void;
  onRevocationAcknowledgedChange(acknowledged: boolean): void;
  onSetDeviceAccess?(deviceId: string, enabled: boolean, durationHours?: number): void;
  onRevokeDevice(): void;
  onGlobalResetConfirmationChange(value: string): void;
  onGlobalResetAndRotate(): void;
  onSelectedRejoinBatchIdChange(batchId: string): void;
  onReviewRejoinEntries(decisions: OperatorRecoveryDecision[]): void;
  onReconsiderHeldRejoinEntry(entryId: string): void;
  onRecoveryAgentEndpointChange(endpoint: string): void;
  onRecoveryAgentTokenChange(token: string): void;
  onRecoveryAgentNonceChange(nonce: string): void;
  onConnectRecoveryAgent(): void;
  onRefreshRecoveryAgentStatus(): void;
  onRefreshSnapshots(): void;
  onSnapshotLabelChange(label: string): void;
  onCreateSnapshot(): void;
  onDownloadSnapshot(snapshotId: string): void;
  onImportSnapshot(file: File): void;
  onRestoreConfirmationChange(value: string): void;
  onRestoreReasonChange(value: string): void;
  onEmergencyRestoreAcknowledgedChange(acknowledged: boolean): void;
  onRestoreImportedSnapshot(): void;
}

export type OperatorSnapshotRecoveryState = Pick<
  OperatorDatasetWorkspaceState,
  | 'recoveryAgent'
  | 'recoveryAgentEndpoint'
  | 'recoveryAgentToken'
  | 'recoveryAgentNonce'
  | 'snapshotLabel'
  | 'snapshots'
  | 'importedSnapshot'
  | 'restoreConfirmation'
  | 'restoreReason'
  | 'emergencyRestoreRequired'
  | 'emergencyRestoreAcknowledged'
  | 'emergencyRestoreFailureMessage'
>;
export type OperatorDatasetState = Omit<
  OperatorDatasetWorkspaceState,
  keyof OperatorSnapshotRecoveryState
>;
