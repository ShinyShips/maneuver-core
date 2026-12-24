export type CanonicalDocumentType = 'match-scouting-entry' | 'pit-scouting-entry' | 'scout-profile';

export type CanonicalChangeOperation = 'upsert' | 'tombstone';

export interface CanonicalSyncDocument<TPayload = unknown> {
  documentId: string;
  documentType: CanonicalDocumentType;
  datasetId: string;
  scopeKey?: string;
  revision: number;
  updatedAt: number;
  updatedByDeviceId: string;
  tombstone: boolean;
  payload: TPayload;
}

export interface CanonicalSyncChange<TPayload = unknown> {
  datasetId: string;
  cursor: number;
  documentId: string;
  documentType: CanonicalDocumentType;
  revision: number;
  changedAt: number;
  operation: CanonicalChangeOperation;
  cleanupEventId?: string;
  /** Privileged replacement provenance; bypasses ordinary local merge arbitration. */
  authoritativeReplacement?:
    | { kind: 'restore'; sourceId: string }
    | { kind: 'restore-review'; sourceId: string; entryId: string }
    | { kind: 'rejoin-review'; sourceId: string; entryId: string };
  /** The deletion revision that a newly scouted match replaced. The backend verifies it. */
  rescoutAfterRevision?: number;
  document: CanonicalSyncDocument<TPayload>;
}

export interface TeamDataset {
  datasetId: string;
  displayName: string;
  teamNumber?: number;
  season?: number;
  createdAt: number;
  createdByDeviceId: string;
}

export interface DatasetJoinCredential {
  datasetId: string;
  credentialId: string;
  credentialKind: 'join';
  secret: string;
  createdAt: number;
  expiresAt?: number;
  revokedAt?: number;
}

export interface DatasetCleanupCredential {
  datasetId: string;
  credentialId: string;
  credentialKind: 'cleanup';
  secret: string;
  createdAt: number;
  expiresAt?: number;
  revokedAt?: number;
}

export interface JoinedDeviceIdentity {
  datasetId: string;
  deviceId: string;
  displayName: string;
  joinedAt: number;
  revokedAt?: number;
}

export interface QueueHealth {
  state: 'idle' | 'healthy' | 'offline' | 'blocked' | 'error';
  pendingWrites: number;
  lastSuccessfulSyncAt?: number;
  blockedReason?: string;
}

export interface DatasetHealth {
  datasetId: string;
  documentCount: number;
  deviceCount: number;
  currentCursor: number;
  queueHealth: QueueHealth;
  checkedAt: number;
}

export interface GetJoinedDatasetOverviewInput {
  datasetId: string;
  deviceId: string;
}

export interface DatasetSummarySignals {
  documentCount: number;
  joinedDeviceCount: number;
  currentCursor: number;
  createdAt: number;
  lastChangedAt?: number;
}

export interface CleanupCapableDeviceSummary {
  deviceId: string;
  displayName: string;
}

export interface JoinedDeviceSummary {
  deviceId: string;
  displayName: string;
}

export interface DatasetActorIdentity {
  actorDeviceId: string;
  actorDisplayName: string;
}

export interface SharedRestoreEvent extends DatasetActorIdentity {
  eventId: string;
  occurredAt: number;
  snapshotId: string;
  snapshotLabel: string;
  reason?: string;
}

export interface CanonicalDocumentTarget {
  documentType: CanonicalDocumentType;
  documentId: string;
}

export interface CleanupDatasetEventRecord extends DatasetEventRecordBase {
  eventType: 'cleanup';
  targets: CanonicalDocumentTarget[];
  reason?: string;
}

export interface DeviceRevocationDatasetEventRecord extends DatasetEventRecordBase {
  eventType: 'device-revocation';
  targetDeviceId: string;
  targetDeviceDisplayName: string;
}

interface DatasetEventRecordBase extends DatasetActorIdentity {
  datasetId: string;
  eventId: string;
  occurredAt: number;
}

export interface BackupDatasetEventRecord extends DatasetEventRecordBase {
  eventType: 'backup';
  snapshotId?: string;
  snapshotLabel?: string;
}

export interface RestoreDatasetEventRecord extends DatasetEventRecordBase, SharedRestoreEvent {
  eventType: 'restore';
}

export interface GlobalRejoinResetDatasetEventRecord extends DatasetEventRecordBase {
  eventType: 'global-rejoin-reset';
  revokedDeviceCount: number;
  revokedJoinCredentialCount: number;
  replacementJoinCredentialId: string;
}

export type DatasetEventRecord =
  | BackupDatasetEventRecord
  | CleanupDatasetEventRecord
  | DeviceRevocationDatasetEventRecord
  | GlobalRejoinResetDatasetEventRecord
  | RestoreDatasetEventRecord;

export interface JoinedDatasetOverview {
  datasetId: string;
  summary: DatasetSummarySignals;
  joinedDevices: JoinedDeviceSummary[];
  cleanupCapableDevices: CleanupCapableDeviceSummary[];
  recentCleanupEvents: CleanupDatasetEventRecord[];
  recentDeviceRevocationEvents: DeviceRevocationDatasetEventRecord[];
  recentRestoreEvents: SharedRestoreEvent[];
  checkedAt: number;
}

export interface CreateDatasetInput {
  displayName: string;
  operatorDeviceId: string;
  teamNumber?: number;
  season?: number;
}

export interface CreateJoinCredentialInput {
  datasetId: string;
  operatorDeviceId: string;
  expiresAt?: number;
  ownerInvite?: { recommendedEventKeys?: string[] };
}

export interface CreateCleanupCredentialInput {
  datasetId: string;
  operatorDeviceId: string;
  expiresAt?: number;
}

export interface ProvisionCleanupAuthorityInput {
  datasetId: string;
  deviceId: string;
  credentialId: string;
  credentialSecret: string;
  credentialExpiresAt?: number;
}

export interface DeprovisionCleanupAuthorityInput {
  datasetId: string;
  deviceId: string;
}

export interface RevokeJoinedDeviceInput {
  datasetId: string;
  actorDeviceId: string;
  targetDeviceId: string;
}

export interface RevokeJoinedDeviceResult {
  device: JoinedDeviceIdentity;
  event: DeviceRevocationDatasetEventRecord;
}

export interface ServerLocalRevokeJoinedDeviceInput extends DatasetActorIdentity {
  datasetId: string;
  targetDeviceId: string;
}

export interface ResetDatasetForRejoinServerLocalInput extends DatasetActorIdentity {
  datasetId: string;
  typedDatasetName: string;
}

export interface GlobalRejoinResetResult {
  operation: 'global-rejoin-reset';
  revokedDeviceIds: string[];
  revokedJoinCredentialIds: string[];
  replacementJoinCredential: DatasetJoinCredential;
  event: GlobalRejoinResetDatasetEventRecord;
}

export interface CleanupAuthorityGrant {
  datasetId: string;
  deviceId: string;
  credentialId: string;
  provisionedAt: number;
  expiresAt?: number;
}

export interface CleanupCanonicalDocumentsInput {
  datasetId: string;
  deviceId: string;
  targets: CanonicalDocumentTarget[];
  reason?: string;
}

export interface ServerLocalCleanupCanonicalDocumentsInput extends DatasetActorIdentity {
  datasetId: string;
  targets: CanonicalDocumentTarget[];
  reason?: string;
}

export interface CleanupCanonicalDocumentsResult {
  cleanedDocuments: CanonicalSyncDocument[];
  cursor: number;
  event: CleanupDatasetEventRecord;
}

export interface PortableDatasetSnapshot {
  protocolVersion: 1;
  snapshotId: string;
  snapshotLabel: string;
  createdAt: number;
  createdBy: DatasetActorIdentity;
  dataset: TeamDataset;
  cursor: number;
  documents: CanonicalSyncDocument[];
}

export interface PortableDatasetSnapshotSummary {
  snapshotId: string;
  snapshotLabel: string;
  createdAt: number;
  createdBy: DatasetActorIdentity;
  datasetId: string;
  datasetDisplayName: string;
  cursor: number;
  documentCount: number;
}

export interface CreatePortableDatasetSnapshotServerLocalInput extends DatasetActorIdentity {
  datasetId: string;
  snapshotLabel: string;
}

export interface RestorePortableDatasetSnapshotServerLocalInput extends DatasetActorIdentity {
  datasetId: string;
  snapshot: PortableDatasetSnapshot;
  warningAccepted: boolean;
  typedDatasetName: string;
  reason?: string;
  emergencyOverrideToken?: string;
}

export interface RestorePortableDatasetSnapshotResult {
  status: 'restored';
  restoredDocuments: CanonicalSyncDocument[];
  cursor: number;
  event: RestoreDatasetEventRecord;
  safetySnapshot?: PortableDatasetSnapshot;
}

export type ServerLocalRestoreResult =
  | {
      status: 'confirmation-required';
      requiredDatasetName: string;
    }
  | {
      status: 'emergency-override-required';
      safetySnapshotError: string;
      emergencyOverrideToken: string;
      emergencyOverrideExpiresAt: number;
    }
  | RestorePortableDatasetSnapshotResult;

export interface RotateJoinCredentialInput extends CreateJoinCredentialInput {
  previousCredentialId: string;
}

export interface JoinDatasetInput {
  datasetId: string;
  credentialId: string;
  credentialSecret: string;
  deviceId: string;
  deviceDisplayName: string;
}

export interface PushDocumentsInput<TPayload = unknown> {
  datasetId: string;
  deviceId: string;
  /** First-use identities must be claimed atomically before merging with another device's profile. */
  unboundScoutProfileIds?: string[];
  documents: Array<
    Omit<
      CanonicalSyncDocument<TPayload>,
      'datasetId' | 'revision' | 'updatedAt' | 'updatedByDeviceId'
    > & {
      /** Only a newly scouted match can reference the deletion applied before submission. */
      rescoutAfterRevision?: number;
    }
  >;
}

export interface PushDocumentsResult<TPayload = unknown> {
  committed: CanonicalSyncDocument<TPayload>[];
  /** Unchanged authoritative records. Preserve conflicting local work before acknowledging it. */
  blockedByCleanup?: CanonicalSyncDocument<TPayload>[];
  cursor: number;
  /** Transaction cursor immediately before a single newly published change. Absent on replay. */
  appendedAfterCursor?: number;
}

export interface PullChangesInput {
  datasetId: string;
  deviceId: string;
  afterCursor: number;
  pageSize?: number;
  /** Replays must not certify newer changes that the caller will not apply. */
  throughCursor?: number;
  eventKeys?: readonly string[];
}

export interface PullChangesResult<TPayload = unknown> {
  changes: CanonicalSyncChange<TPayload>[];
  nextCursor: number;
  /** Published boundary after draining all selected events and profiles. */
  scannedThrough?: number;
  hasMore: boolean;
}

export type RejoinRecoveryBatchStatus = 'pending' | 'partially-reviewed' | 'completed';

export type RejoinRecoveryEntryStatus = 'pending' | 'imported' | 'held';

export type RejoinRecoveryDocumentCandidate<TPayload = unknown> = Omit<
  CanonicalSyncDocument<TPayload>,
  'datasetId' | 'revision' | 'updatedAt' | 'updatedByDeviceId'
>;

export interface RejoinRecoveryEntry<TPayload = unknown> {
  entryId: string;
  status: RejoinRecoveryEntryStatus;
  document: RejoinRecoveryDocumentCandidate<TPayload>;
}

export interface RejoinRecoveryBatch<TPayload = unknown> {
  batchId: string;
  datasetId: string;
  revokedDeviceId: string;
  submittedByDeviceId: string;
  submittedAt: number;
  status: RejoinRecoveryBatchStatus;
  entries: RejoinRecoveryEntry<TPayload>[];
}

export interface SubmitRejoinRecoveryBatchInput<TPayload = unknown> {
  /** Stable retry identity for one immutable submission chunk. */
  submissionId?: string;
  datasetId: string;
  deviceId: string;
  revokedDeviceId: string;
  documents: RejoinRecoveryDocumentCandidate<TPayload>[];
}

export interface GetSubmittedRejoinRecoveryBatchInput {
  datasetId: string;
  deviceId: string;
  batchId: string;
}

export interface ListRejoinRecoveryBatchesInput {
  datasetId: string;
  deviceId: string;
}

export type RejoinRecoveryPreviewStatus = 'smart-merge' | 'no-change' | 'manual-conflict';

export interface RejoinRecoveryPreviewEntry<TPayload = unknown> {
  entry: RejoinRecoveryEntry<TPayload>;
  previewStatus: RejoinRecoveryPreviewStatus;
  canonicalDocument?: CanonicalSyncDocument<TPayload>;
  proposedDocument?: RejoinRecoveryDocumentCandidate<TPayload>;
  conflictKey?: string;
  conflictReason?: string;
}

export interface RejoinRecoveryPreview<TPayload = unknown> {
  batch: RejoinRecoveryBatch<TPayload>;
  entries: RejoinRecoveryPreviewEntry<TPayload>[];
}

export interface PreviewRejoinRecoveryBatchInput extends ListRejoinRecoveryBatchesInput {
  batchId: string;
}

export type RejoinRecoveryDecision =
  | {
      entryId: string;
      action: 'approve';
      resolution: 'smart-merge' | 'use-submitted';
    }
  | {
      entryId: string;
      action: 'reject';
    };

export interface ReviewRejoinRecoveryBatchInput extends PreviewRejoinRecoveryBatchInput {
  decisions: RejoinRecoveryDecision[];
}

export interface ReconsiderRejectedRejoinEntriesInput extends PreviewRejoinRecoveryBatchInput {
  entryIds: string[];
}

export interface ListRejoinRecoveryBatchesServerLocalInput extends DatasetActorIdentity {
  datasetId: string;
}

export interface PreviewRejoinRecoveryBatchServerLocalInput extends ListRejoinRecoveryBatchesServerLocalInput {
  batchId: string;
}

export interface ReviewRejoinRecoveryBatchServerLocalInput extends PreviewRejoinRecoveryBatchServerLocalInput {
  decisions: RejoinRecoveryDecision[];
}

export interface ReconsiderRejectedRejoinEntriesServerLocalInput extends PreviewRejoinRecoveryBatchServerLocalInput {
  entryIds: string[];
}

export interface DatasetAdmissionClient {
  joinDataset(input: JoinDatasetInput): Promise<JoinedDeviceIdentity>;
}

export type RestoreEdit = Pick<CanonicalSyncDocument, 'documentType'|'documentId'|'scopeKey'|'payload'> & {submissionId:string};

export interface JoinedDatasetClient {
  submitRestoreEdit?(datasetId:string,deviceId:string,edit:RestoreEdit):Promise<void>;
  pushDocuments<TPayload = unknown>(
    input: PushDocumentsInput<TPayload>
  ): Promise<PushDocumentsResult<TPayload>>;
  pullChanges<TPayload = unknown>(input: PullChangesInput): Promise<PullChangesResult<TPayload>>;
  submitRejoinRecoveryBatch<TPayload = unknown>(
    input: SubmitRejoinRecoveryBatchInput<TPayload>
  ): Promise<RejoinRecoveryBatch<TPayload>>;
  getSubmittedRejoinRecoveryBatch<TPayload = unknown>(
    input: GetSubmittedRejoinRecoveryBatchInput
  ): Promise<RejoinRecoveryBatch<TPayload>>;
  getDatasetHealth(datasetId: string): Promise<DatasetHealth>;
  getJoinedDatasetOverview(input: GetJoinedDatasetOverviewInput): Promise<JoinedDatasetOverview>;
}

export type LoadCleanupRecords = (datasetId: string) => Promise<CanonicalSyncDocument[]>;

export interface RestoreReview {
  invalid?: boolean;
  datasetId: string;
  group: string;
  id: string;
  version: string | null;
  proposed: CanonicalSyncDocument;
  current: CanonicalSyncDocument;
}

export interface RestoreReviews {
  list(datasetId: string): Promise<RestoreReview[]>;
  decide(item: RestoreReview, decision: 'accept' | 'reject'): Promise<void>;
}

export interface CleanupDeviceClient {
  reviews?: RestoreReviews;
  captureBackup?(datasetId: string): Promise<import('./browserBackup').BackupCapture>;
  listCleanupRecords?: LoadCleanupRecords;
  provisionCleanupAuthority(input: ProvisionCleanupAuthorityInput): Promise<CleanupAuthorityGrant>;
  deprovisionCleanupAuthority(input: DeprovisionCleanupAuthorityInput): Promise<void>;
  revokeJoinedDevice(input: RevokeJoinedDeviceInput): Promise<RevokeJoinedDeviceResult>;
  cleanupCanonicalDocuments(
    input: CleanupCanonicalDocumentsInput
  ): Promise<CleanupCanonicalDocumentsResult>;
  listRejoinRecoveryBatches(input: ListRejoinRecoveryBatchesInput): Promise<RejoinRecoveryBatch[]>;
  previewRejoinRecoveryBatch<TPayload = unknown>(
    input: PreviewRejoinRecoveryBatchInput
  ): Promise<RejoinRecoveryPreview<TPayload>>;
  reviewRejoinRecoveryBatch(input: ReviewRejoinRecoveryBatchInput): Promise<RejoinRecoveryBatch>;
  reconsiderRejectedRejoinEntries(
    input: ReconsiderRejectedRejoinEntriesInput
  ): Promise<RejoinRecoveryBatch>;
}

export interface ScoutRemoteSyncClient
  extends DatasetAdmissionClient, JoinedDatasetClient, CleanupDeviceClient {}

export interface DatasetOperatorClient {
  createDataset(input: CreateDatasetInput): Promise<TeamDataset>;
  createJoinCredential(input: CreateJoinCredentialInput): Promise<DatasetJoinCredential>;
  createCleanupCredential(input: CreateCleanupCredentialInput): Promise<DatasetCleanupCredential>;
  rotateJoinCredential(input: RotateJoinCredentialInput): Promise<DatasetJoinCredential>;
  recordDatasetEvent(input: DatasetEventRecord): Promise<DatasetEventRecord>;
  getDatasetHealth(datasetId: string): Promise<DatasetHealth>;
}

export interface ServerLocalRecoveryClient {
  cleanupCanonicalDocumentsServerLocal(
    input: ServerLocalCleanupCanonicalDocumentsInput
  ): Promise<CleanupCanonicalDocumentsResult>;
  revokeJoinedDeviceServerLocal(
    input: ServerLocalRevokeJoinedDeviceInput
  ): Promise<RevokeJoinedDeviceResult>;
  resetDatasetForRejoinServerLocal(
    input: ResetDatasetForRejoinServerLocalInput
  ): Promise<GlobalRejoinResetResult>;
  listRejoinRecoveryBatchesServerLocal(
    input: ListRejoinRecoveryBatchesServerLocalInput
  ): Promise<RejoinRecoveryBatch[]>;
  previewRejoinRecoveryBatchServerLocal<TPayload = unknown>(
    input: PreviewRejoinRecoveryBatchServerLocalInput
  ): Promise<RejoinRecoveryPreview<TPayload>>;
  reviewRejoinRecoveryBatchServerLocal(
    input: ReviewRejoinRecoveryBatchServerLocalInput
  ): Promise<RejoinRecoveryBatch>;
  reconsiderRejectedRejoinEntriesServerLocal(
    input: ReconsiderRejectedRejoinEntriesServerLocalInput
  ): Promise<RejoinRecoveryBatch>;
  createPortableDatasetSnapshotServerLocal(
    input: CreatePortableDatasetSnapshotServerLocalInput
  ): Promise<PortableDatasetSnapshot>;
  listPortableDatasetSnapshotsServerLocal(
    datasetId: string
  ): Promise<PortableDatasetSnapshotSummary[]>;
  getPortableDatasetSnapshotServerLocal(
    datasetId: string,
    snapshotId: string
  ): Promise<PortableDatasetSnapshot>;
  restorePortableDatasetSnapshotServerLocal(
    input: RestorePortableDatasetSnapshotServerLocalInput
  ): Promise<ServerLocalRestoreResult>;
  getDatasetHealth(datasetId: string): Promise<DatasetHealth>;
}
