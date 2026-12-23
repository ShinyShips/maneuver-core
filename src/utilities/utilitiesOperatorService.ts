import type {
  ActiveTeamDatasetSummary,
  ImportedOperatorSnapshot,
  LocalRecoveryAgentStatus,
  OperatorDatasetHealth,
  OperatorCleanupAuthorityState,
  OperatorCleanupProvisioningArtifact,
  OperatorJoinedDevice,
  OperatorJoinArtifact,
  OperatorRecoveryDecision,
  OperatorRejoinBatchSummary,
  OperatorRejoinPreview,
  OperatorSnapshotSummary,
  OwnedTeamDatasetSummary,
} from './operatorWorkspaceTypes';
import type { LoadCleanupRecords, CanonicalDocumentType } from '@/core/sync/types';

export interface OpenedOperatorDataset {
  dataset: ActiveTeamDatasetSummary;
  joinedDevices: OperatorJoinedDevice[];
}

export interface CanonicalCleanupTarget {
  documentType: CanonicalDocumentType;
  documentId: string;
}

export interface CreateOperatorDatasetInput {
  resumeImportId?: string;
  backup?: import('@/core/sync/browserBackup').BrowserBackup;
  displayName: string;
  operatorDeviceId: string;
  teamNumber?: number;
  season?: number;
  recommendedEventKeys?: string[];
}

export interface CreatedOperatorDataset {
  dataset: ActiveTeamDatasetSummary;
  joinArtifact: OperatorJoinArtifact;
}

export interface UtilitiesOperatorService {
  createDataset(input: CreateOperatorDatasetInput): Promise<CreatedOperatorDataset>;
  listOwnedDatasets(): Promise<OwnedTeamDatasetSummary[]>;
  openDataset(input: { datasetId: string }): Promise<OpenedOperatorDataset>;
  getDatasetHealth(input: { datasetId: string }): Promise<OperatorDatasetHealth>;
  serializeCurrentJoinArtifact(input: { datasetId: string }): Promise<OperatorJoinArtifact | null>;
  disconnectEveryone?(input: {
    datasetId: string;
    confirmation: string;
  }): Promise<OperatorJoinArtifact>;
  rotateJoinCredential(input: { datasetId: string }): Promise<OperatorJoinArtifact>;
  getCleanupAuthorityState(): OperatorCleanupAuthorityState;
  createCleanupProvisioningArtifact(input: {
    datasetId: string;
    deviceId: string;
  }): Promise<OperatorCleanupProvisioningArtifact>;
  provisionCleanupAuthority(input: {
    artifactJson: string;
  }): Promise<OperatorCleanupAuthorityState>;
  disconnectCleanupAuthority(): Promise<void>;
  acknowledgeGlobalReset(input: { datasetId: string }): void;
  clearSensitiveState(): Promise<void>;
  listCleanupRecords?: LoadCleanupRecords;
  cleanupCanonicalDocuments(input: {
    datasetId: string;
    targets: CanonicalCleanupTarget[];
    reason: string;
  }): Promise<void>;
  setDeviceAccess?(input: {
    datasetId: string;
    deviceId: string;
    enabled: boolean;
    expiresAt?: number;
  }): Promise<void>;
  revokeJoinedDevice(input: { datasetId: string; deviceId: string }): Promise<void>;
  listRejoinBatches(input: { datasetId: string }): Promise<OperatorRejoinBatchSummary[]>;
  previewRejoinBatch(input: { datasetId: string; batchId: string }): Promise<OperatorRejoinPreview>;
  reviewRejoinEntries(input: {
    datasetId: string;
    batchId: string;
    decisions: OperatorRecoveryDecision[];
  }): Promise<void>;
  reconsiderHeldRejoinEntry(input: {
    datasetId: string;
    batchId: string;
    entryId: string;
  }): Promise<void>;
}

export interface RecoveryAgentDownload {
  fileName: string;
  json: string;
}

export type RecoveryAgentRestoreResult =
  | { status: 'restored' }
  | { status: 'emergency-override-required'; message: string };

export interface UtilitiesRecoveryAgentPort {
  /** The returned status and thrown errors must not contain the bearer token or nonce. */
  connect(input: {
    endpoint: string;
    bearerToken: string;
    nonce: string;
  }): Promise<LocalRecoveryAgentStatus>;
  getStatus(input: { endpoint: string }): Promise<LocalRecoveryAgentStatus>;
  clearSensitiveState(): void;
  globalResetAndRotate(input: {
    datasetId: string;
    datasetName: string;
  }): Promise<OperatorJoinArtifact>;
  listSnapshots(input: { datasetId: string }): Promise<OperatorSnapshotSummary[]>;
  createSnapshot(input: { datasetId: string; label: string }): Promise<OperatorSnapshotSummary>;
  downloadSnapshot(input: {
    datasetId: string;
    snapshotId: string;
  }): Promise<RecoveryAgentDownload>;
  inspectSnapshot(input: { file: File }): Promise<ImportedOperatorSnapshot>;
  restoreSnapshot(input: {
    datasetId: string;
    snapshot: ImportedOperatorSnapshot;
    typedDatasetName: string;
    reason: string;
    /**
     * True only on a retry after this port returned emergency-override-required. The port keeps
     * the opaque override token in memory; it never crosses this Utilities seam.
     */
    emergencyOverrideAcknowledged: boolean;
  }): Promise<RecoveryAgentRestoreResult>;
}

export interface OperatorBrowserEffects {
  copyText(text: string): Promise<void>;
  downloadText(input: { fileName: string; text: string; mediaType: string }): void;
}

export const OPERATOR_SESSION_ENDED_MESSAGE =
  'The operator session ended before this Utilities action completed.';
