import type {
  ActiveTeamDatasetSummary,
  OperatorDatasetHealth,
  OperatorCleanupAuthorityState,
  OperatorCleanupProvisioningArtifact,
  OperatorJoinedDevice,
  OperatorJoinArtifact,
  OperatorRecoveryDecision,
  OperatorRejoinBatchSummary,
  OperatorRejoinPreview,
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

export interface OperatorBrowserEffects {
  copyText(text: string): Promise<void>;
  downloadText(input: { fileName: string; text: string; mediaType: string }): void;
}

export const OPERATOR_SESSION_ENDED_MESSAGE =
  'The operator session ended before this Utilities action completed.';
