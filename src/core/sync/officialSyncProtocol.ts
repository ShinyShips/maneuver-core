import { createCanonicalDocumentKey } from './canonicalDocumentIdentity';
import {
  CanonicalDocumentManualConflictError,
  reconcileCanonicalDocumentCandidate,
} from './canonicalDocumentReconciliation';
import { RemoteSyncDeviceNotJoinedError, RemoteSyncDeviceRevokedError } from './remoteSyncErrors';
import {
  createCanonicalCleanupPlan,
  type CanonicalCleanupCandidate,
} from './canonicalDocumentCleanup';
import type { CleanupCapabilityProjection } from './datasetOverview';
import {
  PortableDatasetRecoveryProtocol,
  type PortableDatasetRecoveryStore,
} from './portableDatasetRecoveryProtocol';
import {
  applyRejoinRecoveryDecision,
  getPendingRejoinRecoveryEntry,
  planRejoinRecoveryDecision,
  previewRejoinRecoveryEntry,
  reconsiderHeldRejoinRecoveryEntries,
} from './rejoinRecoveryModel';
import type {
  CanonicalDocumentTarget,
  CanonicalDocumentType,
  CanonicalSyncChange,
  CanonicalSyncDocument,
  CleanupAuthorityGrant,
  CleanupCanonicalDocumentsInput,
  CleanupCanonicalDocumentsResult,
  CleanupDatasetEventRecord,
  CreatePortableDatasetSnapshotServerLocalInput,
  CreateCleanupCredentialInput,
  CreateDatasetInput,
  CreateJoinCredentialInput,
  DatasetCleanupCredential,
  DatasetJoinCredential,
  DeprovisionCleanupAuthorityInput,
  DeviceRevocationDatasetEventRecord,
  GetSubmittedRejoinRecoveryBatchInput,
  GlobalRejoinResetResult,
  JoinDatasetInput,
  JoinedDeviceIdentity,
  ListRejoinRecoveryBatchesInput,
  ListRejoinRecoveryBatchesServerLocalInput,
  PreviewRejoinRecoveryBatchInput,
  PreviewRejoinRecoveryBatchServerLocalInput,
  PortableDatasetSnapshot,
  ProvisionCleanupAuthorityInput,
  PushDocumentsInput,
  PushDocumentsResult,
  ResetDatasetForRejoinServerLocalInput,
  ReconsiderRejectedRejoinEntriesInput,
  ReconsiderRejectedRejoinEntriesServerLocalInput,
  RejoinRecoveryBatch,
  RejoinRecoveryPreview,
  RevokeJoinedDeviceInput,
  RevokeJoinedDeviceResult,
  RotateJoinCredentialInput,
  ReviewRejoinRecoveryBatchInput,
  ReviewRejoinRecoveryBatchServerLocalInput,
  RestorePortableDatasetSnapshotServerLocalInput,
  ServerLocalCleanupCanonicalDocumentsInput,
  ServerLocalRestoreResult,
  ServerLocalRevokeJoinedDeviceInput,
  SubmitRejoinRecoveryBatchInput,
  TeamDataset,
} from './types';

const SYNC_AUTHORITY_DEVICE_ID = 'maneuver-sync-authority';

export type DatasetMutationLock = 'restore' | 'membership-reset';

export interface CanonicalDocumentCommitTarget {
  documentType: CanonicalDocumentType;
  documentId: string;
}

export interface CanonicalDocumentCommitRequest {
  datasetId: string;
  deviceId: string;
  targets: CanonicalDocumentCommitTarget[];
}

export interface CanonicalDocumentCommitSnapshot<TPayload = unknown> {
  activeDatasetMutation?: DatasetMutationLock;
  device?: JoinedDeviceIdentity;
  cursor: number;
  existingDocuments: Array<CanonicalSyncDocument<TPayload> | undefined>;
}

export interface CanonicalDocumentCommitPlan<TPayload = unknown> {
  documentsToWrite: CanonicalSyncDocument<TPayload>[];
  changesToAppend: CanonicalSyncChange<TPayload>[];
  nextCursor: number;
  result: PushDocumentsResult<TPayload>;
}

export type CanonicalDocumentCommitDecider<TPayload = unknown> = (
  snapshot: CanonicalDocumentCommitSnapshot<TPayload>
) => CanonicalDocumentCommitPlan<TPayload>;

export interface CanonicalDocumentCommitStore {
  withTransaction<TPayload = unknown>(
    request: CanonicalDocumentCommitRequest,
    decide: CanonicalDocumentCommitDecider<TPayload>
  ): Promise<PushDocumentsResult<TPayload>>;
}

export interface StoredJoinCredential extends DatasetJoinCredential {
  createdByDeviceId: string;
}

export interface TeamDatasetMembershipTransactionRequest {
  datasetId: string;
  credentialIds?: string[];
  deviceIds?: string[];
}

export interface TeamDatasetMembershipSnapshot {
  activeDatasetMutation?: DatasetMutationLock;
  dataset?: TeamDataset;
  credentials: Map<string, StoredJoinCredential>;
  devices: Map<string, JoinedDeviceIdentity>;
}

export interface TeamDatasetMembershipMutation<TResult> {
  credentialsToWrite: StoredJoinCredential[];
  devicesToWrite: JoinedDeviceIdentity[];
  cleanupAuthorityDeviceIdsToClear: string[];
  result: TResult;
}

export type TeamDatasetMembershipDecider<TResult> = (
  snapshot: TeamDatasetMembershipSnapshot
) => TeamDatasetMembershipMutation<TResult>;

export interface TeamDatasetMembershipStore {
  createDataset(dataset: TeamDataset): Promise<void>;
  withTransaction<TResult>(
    request: TeamDatasetMembershipTransactionRequest,
    decide: TeamDatasetMembershipDecider<TResult>
  ): Promise<TResult>;
  withGlobalRejoinReset<TResult>(
    datasetId: string,
    decide: TeamDatasetMembershipDecider<TResult>
  ): Promise<TResult>;
}

export interface StoredCleanupCredential extends DatasetCleanupCredential {
  createdByDeviceId: string;
}

export interface CleanupAuthorityClaim {
  deviceId: string;
  credentialId: string;
  credentialSecret: string;
  provisionedAt: number;
  expiresAt?: number;
}

export interface CleanupAuthorityProvisioningRequest {
  datasetId: string;
  deviceId: string;
  claim: CleanupAuthorityClaim;
  capability: CleanupCapabilityProjection;
}

export interface CleanupProtocolTransactionRequest {
  datasetId: string;
  authorizationDeviceId?: string;
  targetDeviceId?: string;
  targets?: CanonicalDocumentTarget[];
}

export interface CleanupProtocolTransactionSnapshot {
  activeDatasetMutation?: DatasetMutationLock;
  authorizationDevice?: JoinedDeviceIdentity;
  authorizationCapability?: CleanupCapabilityProjection;
  targetDevice?: JoinedDeviceIdentity;
  currentCursor: number;
  candidates: CanonicalCleanupCandidate[];
}

export interface CleanupProtocolTransactionMutation<TResult> {
  devicesToWrite: JoinedDeviceIdentity[];
  cleanupAuthorityDeviceIdsToClear: string[];
  documentsToWrite: CanonicalSyncDocument[];
  changesToAppend: CanonicalSyncChange[];
  nextCursor?: number;
  event?: CleanupDatasetEventRecord | DeviceRevocationDatasetEventRecord;
  result: TResult;
}

export type CleanupProtocolTransactionDecider<TResult> = (
  snapshot: CleanupProtocolTransactionSnapshot
) => CleanupProtocolTransactionMutation<TResult>;

export interface CleanupProtocolStore {
  createCredential(credential: StoredCleanupCredential): Promise<void>;
  provisionAuthority(request: CleanupAuthorityProvisioningRequest): Promise<void>;
  deprovisionAuthority(datasetId: string, deviceId: string): Promise<void>;
  withTransaction<TResult>(
    request: CleanupProtocolTransactionRequest,
    decide: CleanupProtocolTransactionDecider<TResult>
  ): Promise<TResult>;
}

export interface RejoinRecoveryAuthorizationSnapshot {
  activeDatasetMutation?: DatasetMutationLock;
  authorizationDevice?: JoinedDeviceIdentity;
  authorizationCapability?: CleanupCapabilityProjection;
}

export interface RejoinRecoverySubmissionSnapshot extends RejoinRecoveryAuthorizationSnapshot {
  submittingDevice?: JoinedDeviceIdentity;
  revokedDevice?: JoinedDeviceIdentity;
}

export interface RejoinRecoveryBatchSnapshot<
  TPayload = unknown,
> extends RejoinRecoveryAuthorizationSnapshot {
  batch?: RejoinRecoveryBatch<TPayload>;
  existingDocuments: Array<CanonicalSyncDocument<TPayload> | undefined>;
  currentCursor: number;
}

export interface RejoinRecoveryBatchesSnapshot extends RejoinRecoveryAuthorizationSnapshot {
  batches: RejoinRecoveryBatch[];
}

export interface RejoinRecoverySubmittedBatchSnapshot<TPayload = unknown> {
  submittingDevice?: JoinedDeviceIdentity;
  batch?: RejoinRecoveryBatch<TPayload>;
}

export interface RejoinRecoveryProtocolMutation<TResult> {
  batchToWrite?: RejoinRecoveryBatch;
  documentsToWrite: CanonicalSyncDocument[];
  changesToAppend: CanonicalSyncChange[];
  nextCursor?: number;
  result: TResult;
}

export interface RejoinRecoverySubmissionRequest {
  datasetId: string;
  submittingDeviceId: string;
  revokedDeviceId: string;
}

export interface RejoinRecoveryBatchRequest {
  datasetId: string;
  batchId: string;
  authorizationDeviceId?: string;
}

export interface RejoinRecoverySubmittedBatchRequest {
  datasetId: string;
  batchId: string;
  submittingDeviceId: string;
}

export type RejoinRecoveryAuthorizer = (snapshot: RejoinRecoveryAuthorizationSnapshot) => void;

export interface RejoinRecoveryProtocolStore {
  withSubmissionTransaction<TResult>(
    request: RejoinRecoverySubmissionRequest,
    decide: (snapshot: RejoinRecoverySubmissionSnapshot) => RejoinRecoveryProtocolMutation<TResult>
  ): Promise<TResult>;
  readBatches(
    datasetId: string,
    authorizationDeviceId: string | undefined,
    authorize: RejoinRecoveryAuthorizer
  ): Promise<RejoinRecoveryBatchesSnapshot>;
  readBatch<TPayload = unknown>(
    request: RejoinRecoveryBatchRequest,
    authorize: RejoinRecoveryAuthorizer
  ): Promise<RejoinRecoveryBatchSnapshot<TPayload>>;
  readSubmittedBatch<TPayload = unknown>(
    request: RejoinRecoverySubmittedBatchRequest
  ): Promise<RejoinRecoverySubmittedBatchSnapshot<TPayload>>;
  withBatchTransaction<TResult>(
    request: RejoinRecoveryBatchRequest,
    authorize: RejoinRecoveryAuthorizer,
    decide: (snapshot: RejoinRecoveryBatchSnapshot) => RejoinRecoveryProtocolMutation<TResult>
  ): Promise<TResult>;
}

interface CleanupCanonicalDocumentsPolicyInput {
  datasetId: string;
  targets: CanonicalDocumentTarget[];
  reason?: string;
  authorizationDeviceId?: string;
  actorDeviceId?: string;
  actorDisplayName?: string;
}

interface RevokeJoinedDevicePolicyInput {
  datasetId: string;
  targetDeviceId: string;
  authorizationDeviceId?: string;
  actorDeviceId?: string;
  actorDisplayName?: string;
}

interface RejoinRecoveryReviewPolicyInput {
  datasetId: string;
  batchId: string;
  decisions: ReviewRejoinRecoveryBatchInput['decisions'];
  authorizationDeviceId?: string;
  actorDeviceId?: string;
}

interface RejoinRecoveryReconsiderationPolicyInput {
  datasetId: string;
  batchId: string;
  entryIds: string[];
  authorizationDeviceId?: string;
}

interface ProtocolAuthorizationSnapshot {
  activeDatasetMutation?: DatasetMutationLock;
  authorizationDevice?: JoinedDeviceIdentity;
  authorizationCapability?: CleanupCapabilityProjection;
}

export interface OfficialSyncProtocolRuntime {
  now(): number;
  randomId(): string;
}

export interface OfficialSyncProtocolOptions {
  runtime?: OfficialSyncProtocolRuntime;
  portableDatasetRecoveryStore?: PortableDatasetRecoveryStore;
}

const defaultRuntime: OfficialSyncProtocolRuntime = {
  now: () => Date.now(),
  randomId: () => crypto.randomUUID(),
};

function isOfficialSyncProtocolRuntime(
  value: OfficialSyncProtocolOptions | OfficialSyncProtocolRuntime
): value is OfficialSyncProtocolRuntime {
  return 'now' in value && 'randomId' in value;
}

export class OfficialSyncProtocol {
  private readonly runtime: OfficialSyncProtocolRuntime;
  private readonly portableDatasetRecoveryProtocol?: PortableDatasetRecoveryProtocol;

  constructor(
    private readonly canonicalDocumentCommitStore: CanonicalDocumentCommitStore,
    private readonly teamDatasetMembershipStore: TeamDatasetMembershipStore,
    private readonly cleanupProtocolStore: CleanupProtocolStore,
    private readonly rejoinRecoveryProtocolStore: RejoinRecoveryProtocolStore,
    options: OfficialSyncProtocolOptions | OfficialSyncProtocolRuntime = {}
  ) {
    const normalizedOptions = isOfficialSyncProtocolRuntime(options)
      ? { runtime: options }
      : options;
    this.runtime = normalizedOptions.runtime ?? defaultRuntime;
    this.portableDatasetRecoveryProtocol = normalizedOptions.portableDatasetRecoveryStore
      ? new PortableDatasetRecoveryProtocol(
          normalizedOptions.portableDatasetRecoveryStore,
          this.runtime
        )
      : undefined;
  }

  async createPortableDatasetSnapshotServerLocal(
    input: CreatePortableDatasetSnapshotServerLocalInput
  ): Promise<PortableDatasetSnapshot> {
    return this.requirePortableDatasetRecoveryProtocol().createSnapshot(input);
  }

  async getPortableDatasetSnapshotServerLocal(
    datasetId: string,
    snapshotId: string
  ): Promise<PortableDatasetSnapshot> {
    return this.requirePortableDatasetRecoveryProtocol().getSnapshot(datasetId, snapshotId);
  }

  async restorePortableDatasetSnapshotServerLocal(
    input: RestorePortableDatasetSnapshotServerLocalInput
  ): Promise<ServerLocalRestoreResult> {
    return this.requirePortableDatasetRecoveryProtocol().restore(input);
  }

  private requirePortableDatasetRecoveryProtocol(): PortableDatasetRecoveryProtocol {
    if (!this.portableDatasetRecoveryProtocol) {
      throw new Error('Portable dataset recovery requires a privileged server adapter.');
    }
    return this.portableDatasetRecoveryProtocol;
  }

  async createDataset(input: CreateDatasetInput): Promise<TeamDataset> {
    const dataset: TeamDataset = {
      datasetId: this.runtime.randomId(),
      displayName: input.displayName,
      createdAt: this.runtime.now(),
      createdByDeviceId: input.operatorDeviceId,
      ...(input.teamNumber === undefined ? {} : { teamNumber: input.teamNumber }),
      ...(input.season === undefined ? {} : { season: input.season }),
    };

    await this.teamDatasetMembershipStore.createDataset(dataset);
    return dataset;
  }

  async createJoinCredential(input: CreateJoinCredentialInput): Promise<DatasetJoinCredential> {
    const credential = this.createStoredJoinCredential(input, this.runtime.now());

    return this.teamDatasetMembershipStore.withTransaction(
      { datasetId: input.datasetId },
      snapshot => {
        this.assertMembershipMutationAllowed(snapshot, input.datasetId);
        return membershipMutation({
          credentialsToWrite: [credential],
          result: credential,
        });
      }
    );
  }

  async rotateJoinCredential(input: RotateJoinCredentialInput): Promise<DatasetJoinCredential> {
    const rotatedAt = this.runtime.now();
    const replacement = this.createStoredJoinCredential(input, rotatedAt);

    return this.teamDatasetMembershipStore.withTransaction(
      {
        datasetId: input.datasetId,
        credentialIds: [input.previousCredentialId],
      },
      snapshot => {
        this.assertMembershipMutationAllowed(snapshot, input.datasetId);
        const previous = snapshot.credentials.get(input.previousCredentialId);
        if (!previous || previous.credentialKind !== 'join') {
          throw new Error('Previous join credential not found.');
        }
        return membershipMutation({
          credentialsToWrite: [{ ...previous, revokedAt: rotatedAt }, replacement],
          result: replacement,
        });
      }
    );
  }

  async joinDataset(input: JoinDatasetInput): Promise<JoinedDeviceIdentity> {
    const datasetId = input.artifact.datasetId;

    return this.teamDatasetMembershipStore.withTransaction(
      {
        datasetId,
        credentialIds: [input.artifact.credentialId],
        deviceIds: [input.deviceId],
      },
      snapshot => {
        this.assertMembershipMutationAllowed(snapshot, datasetId);
        const existingDevice = snapshot.devices.get(input.deviceId);
        if (existingDevice?.revokedAt !== undefined) {
          throw new RemoteSyncDeviceRevokedError(datasetId, input.deviceId);
        }
        const credential = snapshot.credentials.get(input.artifact.credentialId);
        if (!credential) {
          throw new Error('Dataset join credential not found.');
        }
        if (credential.credentialKind !== 'join') {
          throw new Error('Dataset credential is not valid for joining.');
        }
        if (credential.revokedAt !== undefined) {
          throw new Error('Dataset join credential has been revoked.');
        }
        if (credential.expiresAt !== undefined && credential.expiresAt <= this.runtime.now()) {
          throw new Error('Dataset join credential has expired.');
        }
        if (credential.secret !== input.artifact.credentialSecret) {
          throw new Error('Dataset join credential secret does not match.');
        }

        const identity: JoinedDeviceIdentity = {
          datasetId,
          deviceId: input.deviceId,
          displayName: input.deviceDisplayName,
          joinedAt: this.runtime.now(),
        };
        return membershipMutation({
          devicesToWrite: [identity],
          result: identity,
        });
      }
    );
  }

  async resetDatasetForRejoinServerLocal(
    input: ResetDatasetForRejoinServerLocalInput
  ): Promise<GlobalRejoinResetResult> {
    return this.teamDatasetMembershipStore.withGlobalRejoinReset(input.datasetId, snapshot => {
      if (!snapshot.dataset) {
        throw new Error(`Remote sync dataset not found: ${input.datasetId}`);
      }
      const revokedAt = this.runtime.now();
      const activeDevices = [...snapshot.devices.values()].filter(
        device => device.revokedAt === undefined
      );
      const activeJoinCredentials = [...snapshot.credentials.values()].filter(
        credential => credential.credentialKind === 'join' && credential.revokedAt === undefined
      );
      const replacementJoinCredential = this.createStoredJoinCredential(
        {
          datasetId: input.datasetId,
          operatorDeviceId: input.actorDeviceId,
        },
        revokedAt
      );

      return membershipMutation({
        devicesToWrite: activeDevices.map(device => ({ ...device, revokedAt })),
        credentialsToWrite: [
          ...activeJoinCredentials.map(credential => ({ ...credential, revokedAt })),
          replacementJoinCredential,
        ],
        cleanupAuthorityDeviceIdsToClear: [...snapshot.devices.keys()],
        result: {
          operation: 'global-rejoin-reset',
          revokedDeviceIds: activeDevices.map(device => device.deviceId),
          revokedJoinCredentialIds: activeJoinCredentials.map(
            credential => credential.credentialId
          ),
          replacementJoinCredential,
        },
      });
    });
  }

  async createCleanupCredential(
    input: CreateCleanupCredentialInput
  ): Promise<DatasetCleanupCredential> {
    const credential: StoredCleanupCredential = {
      datasetId: input.datasetId,
      credentialId: this.runtime.randomId(),
      credentialKind: 'cleanup',
      secret: this.runtime.randomId(),
      createdAt: this.runtime.now(),
      createdByDeviceId: input.operatorDeviceId,
      ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }),
    };
    await this.cleanupProtocolStore.createCredential(credential);
    return credential;
  }

  async provisionCleanupAuthority(
    input: ProvisionCleanupAuthorityInput
  ): Promise<CleanupAuthorityGrant> {
    if (
      input.credentialExpiresAt !== undefined &&
      input.credentialExpiresAt <= this.runtime.now()
    ) {
      throw new Error('Cleanup credential has expired.');
    }

    const provisionedAt = this.runtime.now();
    const claim: CleanupAuthorityClaim = {
      deviceId: input.deviceId,
      credentialId: input.credentialId,
      credentialSecret: input.credentialSecret,
      provisionedAt,
      ...(input.credentialExpiresAt === undefined ? {} : { expiresAt: input.credentialExpiresAt }),
    };
    const capability: CleanupCapabilityProjection = {
      deviceId: input.deviceId,
      ...(input.credentialExpiresAt === undefined ? {} : { expiresAt: input.credentialExpiresAt }),
    };
    await this.cleanupProtocolStore.provisionAuthority({
      datasetId: input.datasetId,
      deviceId: input.deviceId,
      claim,
      capability,
    });
    return {
      datasetId: input.datasetId,
      deviceId: input.deviceId,
      credentialId: input.credentialId,
      provisionedAt,
      ...(input.credentialExpiresAt === undefined ? {} : { expiresAt: input.credentialExpiresAt }),
    };
  }

  async deprovisionCleanupAuthority(input: DeprovisionCleanupAuthorityInput): Promise<void> {
    await this.cleanupProtocolStore.deprovisionAuthority(input.datasetId, input.deviceId);
  }

  async revokeJoinedDevice(input: RevokeJoinedDeviceInput): Promise<RevokeJoinedDeviceResult> {
    return this.revokeJoinedDeviceWithPolicy({
      datasetId: input.datasetId,
      targetDeviceId: input.targetDeviceId,
      authorizationDeviceId: input.actorDeviceId,
    });
  }

  async revokeJoinedDeviceServerLocal(
    input: ServerLocalRevokeJoinedDeviceInput
  ): Promise<RevokeJoinedDeviceResult> {
    return this.revokeJoinedDeviceWithPolicy({
      datasetId: input.datasetId,
      targetDeviceId: input.targetDeviceId,
      actorDeviceId: input.actorDeviceId,
      actorDisplayName: input.actorDisplayName,
    });
  }

  async cleanupCanonicalDocuments(
    input: CleanupCanonicalDocumentsInput
  ): Promise<CleanupCanonicalDocumentsResult> {
    return this.cleanupCanonicalDocumentsWithPolicy({
      datasetId: input.datasetId,
      targets: input.targets,
      reason: input.reason,
      authorizationDeviceId: input.deviceId,
    });
  }

  async cleanupCanonicalDocumentsServerLocal(
    input: ServerLocalCleanupCanonicalDocumentsInput
  ): Promise<CleanupCanonicalDocumentsResult> {
    return this.cleanupCanonicalDocumentsWithPolicy({
      datasetId: input.datasetId,
      targets: input.targets,
      reason: input.reason,
      actorDeviceId: input.actorDeviceId,
      actorDisplayName: input.actorDisplayName,
    });
  }

  async submitRejoinRecoveryBatch<TPayload = unknown>(
    input: SubmitRejoinRecoveryBatchInput<TPayload>
  ): Promise<RejoinRecoveryBatch<TPayload>> {
    if (input.documents.length === 0) {
      throw new Error('Rejoin recovery batch must contain at least one document.');
    }
    assertUniqueRejoinRecoveryDocumentTargets(input.documents);
    const batch: RejoinRecoveryBatch<TPayload> = {
      batchId: this.runtime.randomId(),
      datasetId: input.datasetId,
      revokedDeviceId: input.revokedDeviceId,
      submittedByDeviceId: input.deviceId,
      submittedAt: this.runtime.now(),
      status: 'pending',
      entries: input.documents.map(document => ({
        entryId: this.runtime.randomId(),
        status: 'pending',
        document: structuredClone(document),
      })),
    };
    return this.rejoinRecoveryProtocolStore.withSubmissionTransaction(
      {
        datasetId: input.datasetId,
        submittingDeviceId: input.deviceId,
        revokedDeviceId: input.revokedDeviceId,
      },
      snapshot => {
        this.assertNoDatasetMutation(snapshot.activeDatasetMutation, input.datasetId);
        if (!snapshot.submittingDevice || snapshot.submittingDevice.revokedAt !== undefined) {
          throw new Error(`Remote sync device is not joined to dataset ${input.datasetId}.`);
        }
        if (!snapshot.revokedDevice || snapshot.revokedDevice.revokedAt === undefined) {
          throw new Error('Rejoin recovery requires a formerly revoked device.');
        }
        return rejoinRecoveryProtocolMutation({
          batchToWrite: batch as RejoinRecoveryBatch,
          result: batch,
        });
      }
    );
  }

  async getSubmittedRejoinRecoveryBatch<TPayload = unknown>(
    input: GetSubmittedRejoinRecoveryBatchInput
  ): Promise<RejoinRecoveryBatch<TPayload>> {
    const snapshot = await this.rejoinRecoveryProtocolStore.readSubmittedBatch<TPayload>({
      datasetId: input.datasetId,
      submittingDeviceId: input.deviceId,
      batchId: input.batchId,
    });
    if (!snapshot.submittingDevice) {
      throw new RemoteSyncDeviceNotJoinedError(input.datasetId, input.deviceId);
    }
    if (snapshot.submittingDevice.revokedAt !== undefined) {
      throw new RemoteSyncDeviceRevokedError(input.datasetId, input.deviceId);
    }
    if (!snapshot.batch) {
      throw new Error(`Rejoin recovery batch not found: ${input.batchId}`);
    }
    if (snapshot.batch.submittedByDeviceId !== input.deviceId) {
      throw new Error(
        `Rejoin recovery batch ${input.batchId} was not submitted by Remote sync device ${input.deviceId}.`
      );
    }
    return structuredClone(snapshot.batch);
  }

  async listRejoinRecoveryBatches(
    input: ListRejoinRecoveryBatchesInput
  ): Promise<RejoinRecoveryBatch[]> {
    return this.listRejoinRecoveryBatchesWithPolicy(input.datasetId, input.deviceId);
  }

  async listRejoinRecoveryBatchesServerLocal(
    input: ListRejoinRecoveryBatchesServerLocalInput
  ): Promise<RejoinRecoveryBatch[]> {
    return this.listRejoinRecoveryBatchesWithPolicy(input.datasetId);
  }

  async previewRejoinRecoveryBatch<TPayload = unknown>(
    input: PreviewRejoinRecoveryBatchInput
  ): Promise<RejoinRecoveryPreview<TPayload>> {
    return this.previewRejoinRecoveryBatchWithPolicy<TPayload>(
      input.datasetId,
      input.batchId,
      input.deviceId
    );
  }

  async previewRejoinRecoveryBatchServerLocal<TPayload = unknown>(
    input: PreviewRejoinRecoveryBatchServerLocalInput
  ): Promise<RejoinRecoveryPreview<TPayload>> {
    return this.previewRejoinRecoveryBatchWithPolicy<TPayload>(input.datasetId, input.batchId);
  }

  async reviewRejoinRecoveryBatch(
    input: ReviewRejoinRecoveryBatchInput
  ): Promise<RejoinRecoveryBatch> {
    return this.reviewRejoinRecoveryBatchWithPolicy({
      datasetId: input.datasetId,
      batchId: input.batchId,
      decisions: input.decisions,
      authorizationDeviceId: input.deviceId,
      actorDeviceId: input.deviceId,
    });
  }

  async reviewRejoinRecoveryBatchServerLocal(
    input: ReviewRejoinRecoveryBatchServerLocalInput
  ): Promise<RejoinRecoveryBatch> {
    return this.reviewRejoinRecoveryBatchWithPolicy({
      datasetId: input.datasetId,
      batchId: input.batchId,
      decisions: input.decisions,
      actorDeviceId: input.actorDeviceId,
    });
  }

  async reconsiderRejectedRejoinEntries(
    input: ReconsiderRejectedRejoinEntriesInput
  ): Promise<RejoinRecoveryBatch> {
    return this.reconsiderRejectedRejoinEntriesWithPolicy({
      datasetId: input.datasetId,
      batchId: input.batchId,
      entryIds: input.entryIds,
      authorizationDeviceId: input.deviceId,
    });
  }

  async reconsiderRejectedRejoinEntriesServerLocal(
    input: ReconsiderRejectedRejoinEntriesServerLocalInput
  ): Promise<RejoinRecoveryBatch> {
    return this.reconsiderRejectedRejoinEntriesWithPolicy({
      datasetId: input.datasetId,
      batchId: input.batchId,
      entryIds: input.entryIds,
    });
  }

  async pushDocuments<TPayload = unknown>(
    input: PushDocumentsInput<TPayload>
  ): Promise<PushDocumentsResult<TPayload>> {
    return this.canonicalDocumentCommitStore.withTransaction(
      {
        datasetId: input.datasetId,
        deviceId: input.deviceId,
        targets: input.documents.map(document => ({
          documentType: document.documentType,
          documentId: document.documentId,
        })),
      },
      snapshot => this.createCanonicalDocumentCommitPlan(input, snapshot)
    );
  }

  private async listRejoinRecoveryBatchesWithPolicy(
    datasetId: string,
    authorizationDeviceId?: string
  ): Promise<RejoinRecoveryBatch[]> {
    const snapshot = await this.rejoinRecoveryProtocolStore.readBatches(
      datasetId,
      authorizationDeviceId,
      authorization =>
        this.assertCleanupMutationAllowed(authorization, datasetId, authorizationDeviceId, false)
    );
    return snapshot.batches
      .slice()
      .sort((left, right) => left.submittedAt - right.submittedAt)
      .map(batch => structuredClone(batch));
  }

  private async previewRejoinRecoveryBatchWithPolicy<TPayload>(
    datasetId: string,
    batchId: string,
    authorizationDeviceId?: string
  ): Promise<RejoinRecoveryPreview<TPayload>> {
    const snapshot = await this.rejoinRecoveryProtocolStore.readBatch<TPayload>(
      {
        datasetId,
        batchId,
        ...(authorizationDeviceId === undefined ? {} : { authorizationDeviceId }),
      },
      authorization =>
        this.assertCleanupMutationAllowed(authorization, datasetId, authorizationDeviceId, false)
    );
    if (!snapshot.batch) {
      throw new Error(`Rejoin recovery batch not found: ${batchId}`);
    }
    assertUniqueRejoinRecoveryDocumentTargets(snapshot.batch.entries.map(entry => entry.document));
    return {
      batch: structuredClone(snapshot.batch),
      entries: snapshot.batch.entries.map((entry, index) =>
        structuredClone(previewRejoinRecoveryEntry(snapshot.existingDocuments[index], entry))
      ),
    };
  }

  private async reviewRejoinRecoveryBatchWithPolicy(
    input: RejoinRecoveryReviewPolicyInput
  ): Promise<RejoinRecoveryBatch> {
    return this.rejoinRecoveryProtocolStore.withBatchTransaction(
      {
        datasetId: input.datasetId,
        batchId: input.batchId,
        ...(input.authorizationDeviceId === undefined
          ? {}
          : { authorizationDeviceId: input.authorizationDeviceId }),
      },
      authorization =>
        this.assertCleanupMutationAllowed(
          authorization,
          input.datasetId,
          input.authorizationDeviceId
        ),
      snapshot => {
        if (!snapshot.batch) {
          throw new Error(`Rejoin recovery batch not found: ${input.batchId}`);
        }
        assertUniqueRejoinRecoveryDocumentTargets(
          snapshot.batch.entries.map(entry => entry.document)
        );
        const actorDeviceId = input.actorDeviceId ?? input.authorizationDeviceId;
        if (!actorDeviceId) {
          throw new Error('Rejoin recovery review requires an attributed actor.');
        }
        const batch = structuredClone(snapshot.batch);
        const documentsToWrite: CanonicalSyncDocument[] = [];
        const changesToAppend: CanonicalSyncChange[] = [];
        let nextCursor = snapshot.currentCursor;

        for (const decision of input.decisions) {
          const entry = getPendingRejoinRecoveryEntry(batch, decision.entryId);
          const entryIndex = batch.entries.findIndex(
            candidate => candidate.entryId === entry.entryId
          );
          const existing =
            decision.action === 'approve' ? snapshot.existingDocuments[entryIndex] : undefined;
          const decisionPlan = planRejoinRecoveryDecision(entry, decision, existing);
          if (decisionPlan.documentCandidate) {
            const updatedAt = this.runtime.now();
            const committedDocument: CanonicalSyncDocument = {
              ...decisionPlan.documentCandidate,
              datasetId: input.datasetId,
              revision: (existing?.revision ?? 0) + 1,
              updatedAt,
              updatedByDeviceId: actorDeviceId,
            };
            nextCursor += 1;
            documentsToWrite.push(committedDocument);
            changesToAppend.push(
              createCanonicalSyncChange(input.datasetId, nextCursor, committedDocument, updatedAt)
            );
          }
          applyRejoinRecoveryDecision(batch, entry, decisionPlan.nextStatus);
        }

        return rejoinRecoveryProtocolMutation({
          batchToWrite: batch,
          documentsToWrite,
          changesToAppend,
          nextCursor,
          result: batch,
        });
      }
    );
  }

  private async reconsiderRejectedRejoinEntriesWithPolicy(
    input: RejoinRecoveryReconsiderationPolicyInput
  ): Promise<RejoinRecoveryBatch> {
    return this.rejoinRecoveryProtocolStore.withBatchTransaction(
      {
        datasetId: input.datasetId,
        batchId: input.batchId,
        ...(input.authorizationDeviceId === undefined
          ? {}
          : { authorizationDeviceId: input.authorizationDeviceId }),
      },
      authorization =>
        this.assertCleanupMutationAllowed(
          authorization,
          input.datasetId,
          input.authorizationDeviceId
        ),
      snapshot => {
        if (!snapshot.batch) {
          throw new Error(`Rejoin recovery batch not found: ${input.batchId}`);
        }
        const batch = structuredClone(snapshot.batch);
        reconsiderHeldRejoinRecoveryEntries(batch, input.entryIds);
        return rejoinRecoveryProtocolMutation({ batchToWrite: batch, result: batch });
      }
    );
  }

  private async revokeJoinedDeviceWithPolicy(
    input: RevokeJoinedDevicePolicyInput
  ): Promise<RevokeJoinedDeviceResult> {
    return this.cleanupProtocolStore.withTransaction(
      {
        datasetId: input.datasetId,
        targetDeviceId: input.targetDeviceId,
        ...(input.authorizationDeviceId === undefined
          ? {}
          : { authorizationDeviceId: input.authorizationDeviceId }),
      },
      snapshot => {
        this.assertCleanupMutationAllowed(snapshot, input.datasetId, input.authorizationDeviceId);
        if (!snapshot.targetDevice) {
          throw new Error(`Remote sync device is not joined to dataset ${input.datasetId}.`);
        }
        if (snapshot.targetDevice.revokedAt !== undefined) {
          throw new RemoteSyncDeviceRevokedError(input.datasetId, input.targetDeviceId);
        }
        const actorDeviceId = input.authorizationDeviceId ?? input.actorDeviceId;
        const actorDisplayName =
          snapshot.authorizationDevice?.displayName ?? input.actorDisplayName;
        if (!actorDeviceId || !actorDisplayName) {
          throw new Error('Device revocation requires an attributed actor.');
        }
        const revokedAt = this.runtime.now();
        const revokedDevice: JoinedDeviceIdentity = {
          ...snapshot.targetDevice,
          revokedAt,
        };
        const event: DeviceRevocationDatasetEventRecord = {
          datasetId: input.datasetId,
          eventId: this.runtime.randomId(),
          eventType: 'device-revocation',
          actorDeviceId,
          actorDisplayName,
          occurredAt: revokedAt,
          targetDeviceId: revokedDevice.deviceId,
          targetDeviceDisplayName: revokedDevice.displayName,
        };
        return cleanupProtocolMutation({
          devicesToWrite: [revokedDevice],
          cleanupAuthorityDeviceIdsToClear: [input.targetDeviceId],
          event,
          result: { device: revokedDevice, event },
        });
      }
    );
  }

  private async cleanupCanonicalDocumentsWithPolicy(
    input: CleanupCanonicalDocumentsPolicyInput
  ): Promise<CleanupCanonicalDocumentsResult> {
    return this.cleanupProtocolStore.withTransaction(
      {
        datasetId: input.datasetId,
        targets: input.targets,
        ...(input.authorizationDeviceId === undefined
          ? {}
          : { authorizationDeviceId: input.authorizationDeviceId }),
      },
      snapshot => {
        this.assertCleanupMutationAllowed(snapshot, input.datasetId, input.authorizationDeviceId);
        const actorDeviceId = input.authorizationDeviceId ?? input.actorDeviceId;
        const actorDisplayName =
          snapshot.authorizationDevice?.displayName ?? input.actorDisplayName;
        if (!actorDeviceId || !actorDisplayName) {
          throw new Error('Canonical cleanup requires an attributed actor.');
        }
        const plan = createCanonicalCleanupPlan({
          datasetId: input.datasetId,
          candidates: snapshot.candidates,
          currentCursor: snapshot.currentCursor,
          eventId: this.runtime.randomId(),
          occurredAt: this.runtime.now(),
          actorDeviceId,
          actorDisplayName,
          ...(input.reason === undefined ? {} : { reason: input.reason }),
        });
        return cleanupProtocolMutation({
          documentsToWrite: plan.cleanedDocuments,
          changesToAppend: plan.changes,
          nextCursor: plan.cursor,
          event: plan.event,
          result: {
            cleanedDocuments: plan.cleanedDocuments,
            cursor: plan.cursor,
            event: plan.event,
          },
        });
      }
    );
  }

  private assertCleanupMutationAllowed(
    snapshot: ProtocolAuthorizationSnapshot,
    datasetId: string,
    authorizationDeviceId?: string,
    requireMutationAvailability = true
  ): void {
    if (requireMutationAvailability) {
      this.assertNoDatasetMutation(snapshot.activeDatasetMutation, datasetId);
    }
    if (authorizationDeviceId === undefined) return;
    const capability = snapshot.authorizationCapability;
    if (
      !snapshot.authorizationDevice ||
      snapshot.authorizationDevice.revokedAt !== undefined ||
      !capability ||
      capability.revokedAt !== undefined ||
      (capability.expiresAt !== undefined && capability.expiresAt <= this.runtime.now())
    ) {
      throw new Error(
        `Remote sync device ${authorizationDeviceId} does not have cleanup authority.`
      );
    }
  }

  private assertNoDatasetMutation(
    mutation: DatasetMutationLock | undefined,
    datasetId: string
  ): void {
    if (!mutation) return;
    throw new Error(
      `Remote sync dataset ${datasetId} has a ${datasetMutationLabel(mutation)} running.`
    );
  }

  private createCanonicalDocumentCommitPlan<TPayload>(
    input: PushDocumentsInput<TPayload>,
    snapshot: CanonicalDocumentCommitSnapshot<TPayload>
  ): CanonicalDocumentCommitPlan<TPayload> {
    if (snapshot.activeDatasetMutation) {
      throw new Error(
        `Remote sync dataset ${input.datasetId} has a ${datasetMutationLabel(snapshot.activeDatasetMutation)} running.`
      );
    }
    if (!snapshot.device) {
      throw new RemoteSyncDeviceNotJoinedError(input.datasetId, input.deviceId);
    }
    if (snapshot.device.revokedAt !== undefined) {
      throw new RemoteSyncDeviceRevokedError(input.datasetId, input.deviceId);
    }

    let nextCursor = snapshot.cursor;
    const committed: CanonicalSyncDocument<TPayload>[] = [];
    const documentsToWrite: CanonicalSyncDocument<TPayload>[] = [];
    const changesToAppend: CanonicalSyncChange<TPayload>[] = [];
    const workingDocuments = new Map<string, CanonicalSyncDocument<TPayload>>();

    snapshot.existingDocuments.forEach(document => {
      if (document) {
        workingDocuments.set(
          createCanonicalDocumentKey(document.documentType, document.documentId),
          document
        );
      }
    });

    for (const documentCandidate of input.documents) {
      const documentKey = createCanonicalDocumentKey(
        documentCandidate.documentType,
        documentCandidate.documentId
      );
      const existingDocument = workingDocuments.get(documentKey);
      const reconciliation = reconcileCanonicalDocumentCandidate(
        existingDocument,
        documentCandidate
      );

      if (reconciliation.status === 'manual-conflict') {
        throw new CanonicalDocumentManualConflictError(
          reconciliation.conflictKey,
          reconciliation.reason
        );
      }

      if (reconciliation.status === 'no-op') {
        if (existingDocument) {
          nextCursor += 1;
          const authoritativeDocument: CanonicalSyncDocument<TPayload> = {
            ...existingDocument,
            updatedByDeviceId: SYNC_AUTHORITY_DEVICE_ID,
          };
          changesToAppend.push(
            createCanonicalSyncChange(
              input.datasetId,
              nextCursor,
              authoritativeDocument,
              this.runtime.now()
            )
          );
          committed.push(authoritativeDocument);
        }
        continue;
      }

      const updatedAt = this.runtime.now();
      const committedDocument: CanonicalSyncDocument<TPayload> = {
        ...reconciliation.documentCandidate,
        datasetId: input.datasetId,
        revision: (existingDocument?.revision ?? 0) + 1,
        updatedAt,
        updatedByDeviceId: input.deviceId,
      };

      nextCursor += 1;
      workingDocuments.set(documentKey, committedDocument);
      documentsToWrite.push(committedDocument);
      changesToAppend.push(
        createCanonicalSyncChange(input.datasetId, nextCursor, committedDocument, updatedAt)
      );
      committed.push(committedDocument);
    }

    return {
      documentsToWrite,
      changesToAppend,
      nextCursor,
      result: {
        committed,
        cursor: nextCursor,
      },
    };
  }

  private createStoredJoinCredential(
    input: CreateJoinCredentialInput,
    createdAt: number
  ): StoredJoinCredential {
    return {
      datasetId: input.datasetId,
      credentialId: this.runtime.randomId(),
      credentialKind: 'join',
      secret: this.runtime.randomId(),
      createdAt,
      createdByDeviceId: input.operatorDeviceId,
      ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }),
    };
  }

  private assertMembershipMutationAllowed(
    snapshot: TeamDatasetMembershipSnapshot,
    datasetId: string
  ): void {
    if (snapshot.activeDatasetMutation) {
      throw new Error(
        `Remote sync dataset ${datasetId} has a ${datasetMutationLabel(snapshot.activeDatasetMutation)} running.`
      );
    }
    if (!snapshot.dataset) {
      throw new Error(`Remote sync dataset not found: ${datasetId}`);
    }
  }
}

function createCanonicalSyncChange<TPayload>(
  datasetId: string,
  cursor: number,
  document: CanonicalSyncDocument<TPayload>,
  changedAt: number
): CanonicalSyncChange<TPayload> {
  return {
    datasetId,
    cursor,
    documentId: document.documentId,
    documentType: document.documentType,
    revision: document.revision,
    changedAt,
    operation: document.tombstone ? 'tombstone' : 'upsert',
    document,
  };
}

function datasetMutationLabel(kind: DatasetMutationLock): string {
  return kind === 'restore' ? 'recovery action' : 'membership reset';
}

function membershipMutation<TResult>(
  input: Partial<Omit<TeamDatasetMembershipMutation<TResult>, 'result'>> &
    Pick<TeamDatasetMembershipMutation<TResult>, 'result'>
): TeamDatasetMembershipMutation<TResult> {
  return {
    credentialsToWrite: input.credentialsToWrite ?? [],
    devicesToWrite: input.devicesToWrite ?? [],
    cleanupAuthorityDeviceIdsToClear: input.cleanupAuthorityDeviceIdsToClear ?? [],
    result: input.result,
  };
}

function cleanupProtocolMutation<TResult>(
  input: Partial<Omit<CleanupProtocolTransactionMutation<TResult>, 'result'>> &
    Pick<CleanupProtocolTransactionMutation<TResult>, 'result'>
): CleanupProtocolTransactionMutation<TResult> {
  return {
    devicesToWrite: input.devicesToWrite ?? [],
    cleanupAuthorityDeviceIdsToClear: input.cleanupAuthorityDeviceIdsToClear ?? [],
    documentsToWrite: input.documentsToWrite ?? [],
    changesToAppend: input.changesToAppend ?? [],
    ...(input.nextCursor === undefined ? {} : { nextCursor: input.nextCursor }),
    ...(input.event === undefined ? {} : { event: input.event }),
    result: input.result,
  };
}

function rejoinRecoveryProtocolMutation<TResult>(
  input: Partial<Omit<RejoinRecoveryProtocolMutation<TResult>, 'result'>> &
    Pick<RejoinRecoveryProtocolMutation<TResult>, 'result'>
): RejoinRecoveryProtocolMutation<TResult> {
  return {
    ...(input.batchToWrite === undefined ? {} : { batchToWrite: input.batchToWrite }),
    documentsToWrite: input.documentsToWrite ?? [],
    changesToAppend: input.changesToAppend ?? [],
    ...(input.nextCursor === undefined ? {} : { nextCursor: input.nextCursor }),
    result: input.result,
  };
}

function assertUniqueRejoinRecoveryDocumentTargets(
  documents: SubmitRejoinRecoveryBatchInput['documents']
): void {
  const documentKeys = new Set<string>();
  for (const document of documents) {
    const documentKey = createCanonicalDocumentKey(document.documentType, document.documentId);
    if (documentKeys.has(documentKey)) {
      throw new Error(
        `Rejoin recovery batch contains duplicate Canonical document target: ${documentKey}`
      );
    }
    documentKeys.add(documentKey);
  }
}
