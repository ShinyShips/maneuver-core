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
  /** Set when a restore or review replaces a record. Devices apply it even over newer local data. */
  authoritativeReplacement?:
    | { kind: 'restore'; sourceId: string }
    | { kind: 'restore-review'; sourceId: string; entryId: string }
    | { kind: 'rejoin-review'; sourceId: string; entryId: string };
  /** The deletion revision that a newly scouted report replaced. The backend verifies it. */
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

export type DatasetEventRecord =
  | BackupDatasetEventRecord
  | CleanupDatasetEventRecord
  | DeviceRevocationDatasetEventRecord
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
  /** Profiles this device hasn't linked yet. Rejected if another device already uses the name. */
  unboundScoutProfileIds?: string[];
  documents: Array<
    Omit<
      CanonicalSyncDocument<TPayload>,
      'datasetId' | 'revision' | 'updatedAt' | 'updatedByDeviceId'
    > & {
      /** Only a newly scouted report can reference the deletion applied before submission. */
      rescoutAfterRevision?: number;
      /**
       * For a pit report: the version it was edited from. If that's still the latest, the edit
       * replaces it, so cleared answers stay cleared. Otherwise the two are combined.
       */
      basedOnRevision?: number;
    }
  >;
}

export interface PushDocumentsResult<TPayload = unknown> {
  committed: CanonicalSyncDocument<TPayload>[];
  /** Team records this upload wasn't allowed to replace. Save the local edit before clearing it from the queue. */
  blockedByCleanup?: CanonicalSyncDocument<TPayload>[];
  cursor: number;
  /** The cursor just before this upload, if it published exactly one new change. */
  appendedAfterCursor?: number;
}

export interface PullChangesInput {
  datasetId: string;
  deviceId: string;
  afterCursor: number;
  pageSize?: number;
  /** Stop at this cursor, so changes the caller hasn't validated aren't marked as seen. */
  throughCursor?: number;
  eventKeys?: readonly string[];
}

export interface PullChangesResult<TPayload = unknown> {
  changes: CanonicalSyncChange<TPayload>[];
  nextCursor: number;
  /** The latest cursor, set once every change for the selected events has been returned. */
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
  /** Reuse the same ID when retrying, so the submission isn't duplicated. */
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

export interface PitPhotoRequest {
  datasetId: string;
  deviceId: string;
  /** SHA-256 of `data`, so a photo never changes once it's stored. */
  photoId: string;
}

export interface PitPhoto extends PitPhotoRequest {
  scopeKey: string;
  teamNumber: number;
  /** A JPEG data URL. */
  data: string;
}

export interface DatasetAdmissionClient {
  joinDataset(input: JoinDatasetInput): Promise<JoinedDeviceIdentity>;
}

export type RestoreEdit = Pick<CanonicalSyncDocument, 'documentType'|'documentId'|'scopeKey'|'payload'> & {submissionId:string};

export interface JoinedDatasetClient {
  submitRestoreEdit?(datasetId:string,deviceId:string,edit:RestoreEdit):Promise<void>;
  /** Stores a robot photo once. Does nothing if the team already has it. */
  uploadPitPhoto?(photo: PitPhoto): Promise<void>;
  /** Undefined if the team doesn't have this photo. */
  downloadPitPhoto?(input: PitPhotoRequest): Promise<string | undefined>;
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
