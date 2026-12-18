export type {
  CanonicalChangeOperation,
  CanonicalDocumentTarget,
  CanonicalDocumentType,
  CanonicalSyncChange,
  CanonicalSyncDocument,
  CleanupAuthorityGrant,
  CleanupCanonicalDocumentsInput,
  CleanupCanonicalDocumentsResult,
  CleanupDatasetEventRecord,
  DeviceRevocationDatasetEventRecord,
  CreatePortableDatasetSnapshotServerLocalInput,
  CreateCleanupCredentialInput,
  CreateDatasetInput,
  CreateJoinCredentialInput,
  DeprovisionCleanupAuthorityInput,
  DatasetCleanupCredential,
  DatasetActorIdentity,
  DatasetHealth,
  DatasetEventRecord,
  BackupDatasetEventRecord,
  DatasetSummarySignals,
  DatasetJoinCredential,
  JoinDatasetInput,
  JoinedDeviceIdentity,
  JoinedDeviceSummary,
  JoinedDatasetOverview,
  GetJoinedDatasetOverviewInput,
  GetSubmittedRejoinRecoveryBatchInput,
  CleanupCapableDeviceSummary,
  GlobalRejoinResetResult,
  PullChangesInput,
  PullChangesResult,
  RejoinRecoveryBatch,
  RejoinRecoveryBatchStatus,
  RejoinRecoveryDocumentCandidate,
  RejoinRecoveryEntry,
  RejoinRecoveryEntryStatus,
  RejoinRecoveryPreview,
  RejoinRecoveryPreviewEntry,
  RejoinRecoveryPreviewStatus,
  RejoinRecoveryDecision,
  PreviewRejoinRecoveryBatchInput,
  ReviewRejoinRecoveryBatchInput,
  ReconsiderRejectedRejoinEntriesInput,
  ReconsiderRejectedRejoinEntriesServerLocalInput,
  ListRejoinRecoveryBatchesInput,
  ListRejoinRecoveryBatchesServerLocalInput,
  PreviewRejoinRecoveryBatchServerLocalInput,
  ReviewRejoinRecoveryBatchServerLocalInput,
  SubmitRejoinRecoveryBatchInput,
  PortableDatasetSnapshot,
  PortableDatasetSnapshotSummary,
  ProvisionCleanupAuthorityInput,
  PushDocumentsInput,
  PushDocumentsResult,
  QueueHealth,
  RestoreDatasetEventRecord,
  RestorePortableDatasetSnapshotResult,
  RestorePortableDatasetSnapshotServerLocalInput,
  CleanupDeviceClient,
  DatasetAdmissionClient,
  DatasetOperatorClient,
  JoinedDatasetClient,
  ScoutRemoteSyncClient,
  ServerLocalRecoveryClient,
  ServerLocalCleanupCanonicalDocumentsInput,
  ServerLocalRestoreResult,
  RotateJoinCredentialInput,
  RevokeJoinedDeviceInput,
  RevokeJoinedDeviceResult,
  ResetDatasetForRejoinServerLocalInput,
  ServerLocalRevokeJoinedDeviceInput,
  TeamDataset,
  SharedRestoreEvent,
} from './types';

export {
  createCanonicalDocumentIdentity,
  createCanonicalDocumentKey,
  inspectScoutNameCollision,
  normalizeScoutProfileName,
} from './canonicalDocumentIdentity';
export { ServerLocalRestoreFailedError } from './portableDatasetRecoveryProtocol';
export {
  MAX_PORTABLE_DATASET_SNAPSHOT_BYTES,
  assertPortableDatasetSnapshotByteLength,
  assertPortableDatasetSnapshotIdentity,
  assertPortableDatasetSnapshotJsonSize,
  assertPortableDatasetSnapshotSize,
  decodePortableDatasetSnapshot,
  getPortableDatasetSnapshotJsonByteLength,
  parsePortableDatasetSnapshotJson,
  serializePortableDatasetSnapshotJson,
  summarizePortableDatasetSnapshot,
} from './portableDatasetSnapshot';
export {
  clearRemoteSyncConnection,
  createJoinDatasetInput,
  createRemoteSyncConnection,
  loadRemoteSyncConnection,
  parseDatasetJoinArtifact,
  saveRemoteSyncConnection,
} from './remoteSyncConnection';
export {
  parseCleanupDocumentTargets,
  parseDatasetCleanupProvisioningArtifact,
} from './remoteSyncCleanup';
export {
  canonicalDocumentQueue,
  createCanonicalDocumentQueue,
  enqueueScoutingEntryUpsert,
  enqueueScoutProfileUpsert,
} from './canonicalDocumentQueue';
export {
  loadPendingScoutNameCollisions,
  resolveScoutNameCollision,
  ScoutNameCollisionError,
} from './scoutNameCollision';
export { readJoinedDatasetOverview, syncScoutingEntries } from './remoteSyncEngine';
export { configureScoutProfileSyncPort } from './scoutProfileSyncPort';
export {
  loadRejectedRejoinRecoveryEntries,
  loadRejoinRecoveryContext,
  preparePostRejoinRecoveryBatch,
  prepareRejectedRejoinRecoveryEntries,
  refreshPostRejoinRecoveryBatchStatus,
  submitPostRejoinRecoveryBatch,
} from './rejoinRecoveryPreparation';
export {
  createScoutProfileSyncDocumentCandidate,
  reconcileScoutProfile,
} from './scoutProfileDocuments';
export { readScopedOnlineScoutingEntries } from './scopedOnlineExportRead';
export {
  acknowledgeLocalScoutingExportWarning,
  createScoutingDataExport,
  isLocalScoutingExportWarningAcknowledged,
  SCOUTING_EXPORT_SCOPE_LABELS,
} from './scoutingDataExport';
export {
  createEventSyncScope,
  createScopedOnlineExportSelection,
  eventSyncScopeIncludes,
  getEventSyncScope,
  getScopedOnlineExportDefault,
  updateEventSyncScope,
} from './eventSyncScope';
export { createInMemoryRemoteSyncAdapter } from './testing';

export type {
  CanonicalDocumentIdentity,
  CanonicalDocumentIdentityInput,
  ScoutNameCollisionInspection,
} from './canonicalDocumentIdentity';
export type {
  ParseJoinArtifactResult,
  RemoteSyncConnection,
  RemoteSyncDeviceDefaults,
} from './remoteSyncConnection';
export type {
  CleanupProvisioningInvitation,
  DatasetJoinInvitation,
  SupportedBackendConnection,
} from './supportedRemoteSyncBackend';
export type { ParseCleanupProvisioningArtifactResult } from './remoteSyncCleanup';
export type {
  CanonicalDocumentQueue,
  CanonicalDocumentQueueItem,
  MatchScoutingQueueItem,
  ScoutProfileQueueItem,
} from './canonicalDocumentQueue';
export type {
  PendingScoutNameCollision,
  ResolveScoutNameCollisionInput,
} from './scoutNameCollision';
export type { RemoteSyncRunResult } from './remoteSyncEngine';
export type {
  LocalRejoinRecoverySubmission,
  PreparedPostRejoinRecoveryBatch,
  RejectedRejoinRecoveryEntry,
  RevokedDeviceRecoveryContext,
} from './rejoinRecoveryPreparation';
export {
  RemoteSyncDeviceNotJoinedError,
  RemoteSyncDeviceRevokedError,
  ScoutProfileClaimConflictError,
} from './remoteSyncErrors';
export type {
  ScoutProfileReconciliation,
  ScoutProfileSyncDocument,
  ScoutProfileSyncPayload,
} from './scoutProfileDocuments';
export type { ScoutProfileSyncPort } from './scoutProfileSyncPort';
export type { ScopedOnlineScoutingEntriesRead } from './scopedOnlineExportRead';
export type {
  HumanReadableScoutingDataExport,
  ScoutingDataExportOptions,
  ScoutingDataExportRequest,
} from './scoutingDataExport';
export type {
  EventSyncScope,
  EventSyncScopeChangeOptions,
  EventSyncScopeChangeResult,
  ScopedOnlineExportSelection,
} from './eventSyncScope';
