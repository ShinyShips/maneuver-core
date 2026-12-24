import { createCanonicalDocumentKey } from './canonicalDocumentIdentity';
import {
  assertCanonicalDocumentPayload,
  isCanonicalDocumentPayloadValid,
} from './canonicalDocumentValidation';
import {
  CanonicalDocumentManualConflictError,
  reconcileCanonicalDocumentCandidate,
} from './canonicalDocumentReconciliation';
import { RemoteSyncDeviceNotJoinedError, RemoteSyncDeviceRevokedError, ScoutProfileClaimConflictError } from './remoteSyncErrors';
import type { ScoutProfileSyncPayload } from './scoutProfileDocuments';
import {
  createCanonicalCleanupPlan,
  type CanonicalCleanupCandidate,
} from './canonicalDocumentCleanup';
import type { CleanupCapabilityProjection } from './datasetOverview';
import {
  PortableDatasetRecoveryProtocol,
  type PortableDatasetRecoveryStore,
} from './portableDatasetRecoveryProtocol';
import { RejoinRecoveryProtocol, type RejoinRecoveryProtocolStore } from './rejoinRecoveryProtocol';
import { createCanonicalSyncChange } from './canonicalSyncChange';
import {
  assertCleanupAuthorization,
  cleanupAuthorizationDeviceId,
  cleanupAuthorizationRequest,
  datasetMutationLabel,
  type ProtocolAuthorization,
} from './protocolAuthorization';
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
  DatasetEventRecord,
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
  PortableDatasetSnapshotSummary,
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

export type DatasetMutationLock = 'restore' | 'membership-reset';

export interface CanonicalDocumentCommitTarget {
  documentType: CanonicalDocumentType;
  documentId: string;
  requiresExistingRevision?: boolean;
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
  event?: DatasetEventRecord;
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

// Preserve existing imports while the implementation and store contracts live together.
export type {
  RejoinRecoveryAuthorizationSnapshot,
  RejoinRecoverySubmissionSnapshot,
  RejoinRecoveryBatchSnapshot,
  RejoinRecoveryBatchesSnapshot,
  RejoinRecoverySubmittedBatchSnapshot,
  RejoinRecoveryProtocolMutation,
  RejoinRecoverySubmissionRequest,
  RejoinRecoveryBatchRequest,
  RejoinRecoverySubmittedBatchRequest,
  RejoinRecoveryAuthorizer,
  RejoinRecoveryProtocolStore,
} from './rejoinRecoveryProtocol';

interface CleanupCanonicalDocumentsPolicyInput {
  datasetId: string;
  targets: CanonicalDocumentTarget[];
  reason?: string;
  authorization: ProtocolAuthorization;
  actorDeviceId?: string;
  actorDisplayName?: string;
}

interface RevokeJoinedDevicePolicyInput {
  datasetId: string;
  targetDeviceId: string;
  authorization: ProtocolAuthorization;
  actorDeviceId?: string;
  actorDisplayName?: string;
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
  private readonly rejoinRecoveryProtocol: RejoinRecoveryProtocol;
  private readonly portableDatasetRecoveryProtocol?: PortableDatasetRecoveryProtocol;

  constructor(
    private readonly canonicalDocumentCommitStore: CanonicalDocumentCommitStore,
    private readonly teamDatasetMembershipStore: TeamDatasetMembershipStore,
    private readonly cleanupProtocolStore: CleanupProtocolStore,
    rejoinRecoveryProtocolStore: RejoinRecoveryProtocolStore,
    options: OfficialSyncProtocolOptions | OfficialSyncProtocolRuntime = {}
  ) {
    const normalizedOptions = isOfficialSyncProtocolRuntime(options)
      ? { runtime: options }
      : options;
    this.runtime = normalizedOptions.runtime ?? defaultRuntime;
    this.rejoinRecoveryProtocol = new RejoinRecoveryProtocol(
      rejoinRecoveryProtocolStore,
      this.runtime
    );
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

  async listPortableDatasetSnapshotsServerLocal(
    datasetId: string
  ): Promise<PortableDatasetSnapshotSummary[]> {
    return this.requirePortableDatasetRecoveryProtocol().listSnapshots(datasetId);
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
    const datasetId = input.datasetId;

    return this.teamDatasetMembershipStore.withTransaction(
      {
        datasetId,
        credentialIds: [input.credentialId],
        deviceIds: [input.deviceId],
      },
      snapshot => {
        this.assertMembershipMutationAllowed(snapshot, datasetId);
        const existingDevice = snapshot.devices.get(input.deviceId);
        if (existingDevice?.revokedAt !== undefined) {
          throw new RemoteSyncDeviceRevokedError(datasetId, input.deviceId);
        }
        const credential = snapshot.credentials.get(input.credentialId);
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
        if (credential.secret !== input.credentialSecret) {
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
      if (input.typedDatasetName !== snapshot.dataset.displayName) {
        throw new Error('Typed Team dataset name does not match the Global rejoin reset target.');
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
      const event: DatasetEventRecord = {
        datasetId: input.datasetId,
        eventId: this.runtime.randomId(),
        eventType: 'global-rejoin-reset',
        actorDeviceId: input.actorDeviceId,
        actorDisplayName: input.actorDisplayName,
        occurredAt: revokedAt,
        revokedDeviceCount: activeDevices.length,
        revokedJoinCredentialCount: activeJoinCredentials.length,
        replacementJoinCredentialId: replacementJoinCredential.credentialId,
      };

      return membershipMutation({
        devicesToWrite: activeDevices.map(device => ({ ...device, revokedAt })),
        credentialsToWrite: [
          ...activeJoinCredentials.map(credential => ({ ...credential, revokedAt })),
          replacementJoinCredential,
        ],
        cleanupAuthorityDeviceIdsToClear: [...snapshot.devices.keys()],
        event,
        result: {
          operation: 'global-rejoin-reset',
          revokedDeviceIds: activeDevices.map(device => device.deviceId),
          revokedJoinCredentialIds: activeJoinCredentials.map(
            credential => credential.credentialId
          ),
          replacementJoinCredential,
          event,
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
      authorization: { kind: 'cleanup-device', deviceId: input.actorDeviceId },
    });
  }

  async revokeJoinedDeviceServerLocal(
    input: ServerLocalRevokeJoinedDeviceInput
  ): Promise<RevokeJoinedDeviceResult> {
    return this.revokeJoinedDeviceWithPolicy({
      datasetId: input.datasetId,
      targetDeviceId: input.targetDeviceId,
      authorization: { kind: 'server-local' },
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
      authorization: { kind: 'cleanup-device', deviceId: input.deviceId },
    });
  }

  async cleanupCanonicalDocumentsServerLocal(
    input: ServerLocalCleanupCanonicalDocumentsInput
  ): Promise<CleanupCanonicalDocumentsResult> {
    return this.cleanupCanonicalDocumentsWithPolicy({
      datasetId: input.datasetId,
      targets: input.targets,
      reason: input.reason,
      authorization: { kind: 'server-local' },
      actorDeviceId: input.actorDeviceId,
      actorDisplayName: input.actorDisplayName,
    });
  }

  async submitRejoinRecoveryBatch<TPayload = unknown>(
    input: SubmitRejoinRecoveryBatchInput<TPayload>
  ): Promise<RejoinRecoveryBatch<TPayload>> {
    return this.rejoinRecoveryProtocol.submitBatch(input);
  }

  async getSubmittedRejoinRecoveryBatch<TPayload = unknown>(
    input: GetSubmittedRejoinRecoveryBatchInput
  ): Promise<RejoinRecoveryBatch<TPayload>> {
    return this.rejoinRecoveryProtocol.getSubmittedBatch<TPayload>(input);
  }

  async listRejoinRecoveryBatches(
    input: ListRejoinRecoveryBatchesInput
  ): Promise<RejoinRecoveryBatch[]> {
    return this.rejoinRecoveryProtocol.listBatches(input.datasetId, {
      kind: 'cleanup-device',
      deviceId: input.deviceId,
    });
  }

  async listRejoinRecoveryBatchesServerLocal(
    input: ListRejoinRecoveryBatchesServerLocalInput
  ): Promise<RejoinRecoveryBatch[]> {
    return this.rejoinRecoveryProtocol.listBatches(input.datasetId, { kind: 'server-local' });
  }

  async previewRejoinRecoveryBatch<TPayload = unknown>(
    input: PreviewRejoinRecoveryBatchInput
  ): Promise<RejoinRecoveryPreview<TPayload>> {
    return this.rejoinRecoveryProtocol.previewBatch<TPayload>(input.datasetId, input.batchId, {
      kind: 'cleanup-device',
      deviceId: input.deviceId,
    });
  }

  async previewRejoinRecoveryBatchServerLocal<TPayload = unknown>(
    input: PreviewRejoinRecoveryBatchServerLocalInput
  ): Promise<RejoinRecoveryPreview<TPayload>> {
    return this.rejoinRecoveryProtocol.previewBatch<TPayload>(input.datasetId, input.batchId, {
      kind: 'server-local',
    });
  }

  async reviewRejoinRecoveryBatch(
    input: ReviewRejoinRecoveryBatchInput
  ): Promise<RejoinRecoveryBatch> {
    return this.rejoinRecoveryProtocol.reviewBatch({
      ...input,
      authorization: { kind: 'cleanup-device', deviceId: input.deviceId },
      actorDeviceId: input.deviceId,
    });
  }

  async reviewRejoinRecoveryBatchServerLocal(
    input: ReviewRejoinRecoveryBatchServerLocalInput
  ): Promise<RejoinRecoveryBatch> {
    return this.rejoinRecoveryProtocol.reviewBatch({
      ...input,
      authorization: { kind: 'server-local' },
    });
  }

  async reconsiderRejectedRejoinEntries(
    input: ReconsiderRejectedRejoinEntriesInput
  ): Promise<RejoinRecoveryBatch> {
    return this.rejoinRecoveryProtocol.reconsiderEntries({
      ...input,
      authorization: { kind: 'cleanup-device', deviceId: input.deviceId },
    });
  }

  async reconsiderRejectedRejoinEntriesServerLocal(
    input: ReconsiderRejectedRejoinEntriesServerLocalInput
  ): Promise<RejoinRecoveryBatch> {
    return this.rejoinRecoveryProtocol.reconsiderEntries({
      ...input,
      authorization: { kind: 'server-local' },
    });
  }

  async pushDocuments<TPayload = unknown>(
    input: PushDocumentsInput<TPayload>
  ): Promise<PushDocumentsResult<TPayload>> {
    if (input.documents.some(document => document.tombstone)) {
      throw new Error(
        'Destructive shared deletion requires Cleanup authority; ordinary sync accepts upserts only.'
      );
    }
    input.documents.forEach(assertCanonicalDocumentPayload);

    return this.canonicalDocumentCommitStore.withTransaction(
      {
        datasetId: input.datasetId,
        deviceId: input.deviceId,
        targets: input.documents.map(document => ({
          documentType: document.documentType,
          documentId: document.documentId,
          ...(document.rescoutAfterRevision !== undefined ? { requiresExistingRevision: true } : {}),
        })),
      },
      snapshot => this.createCanonicalDocumentCommitPlan(input, snapshot)
    );
  }

  private async revokeJoinedDeviceWithPolicy(
    input: RevokeJoinedDevicePolicyInput
  ): Promise<RevokeJoinedDeviceResult> {
    return this.cleanupProtocolStore.withTransaction(
      {
        datasetId: input.datasetId,
        targetDeviceId: input.targetDeviceId,
        ...cleanupAuthorizationRequest(input.authorization),
      },
      snapshot => {
        assertCleanupAuthorization(snapshot, input.datasetId, input.authorization, this.runtime);
        if (!snapshot.targetDevice) {
          throw new Error(`Remote sync device is not joined to dataset ${input.datasetId}.`);
        }
        if (snapshot.targetDevice.revokedAt !== undefined) {
          throw new RemoteSyncDeviceRevokedError(input.datasetId, input.targetDeviceId);
        }
        const actorDeviceId =
          cleanupAuthorizationDeviceId(input.authorization) ?? input.actorDeviceId;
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
        ...cleanupAuthorizationRequest(input.authorization),
      },
      snapshot => {
        assertCleanupAuthorization(snapshot, input.datasetId, input.authorization, this.runtime);
        const actorDeviceId =
          cleanupAuthorizationDeviceId(input.authorization) ?? input.actorDeviceId;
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
    const blockedByCleanup: CanonicalSyncDocument<TPayload>[] = [];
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
      if (
        documentCandidate.documentType === 'scout-profile' &&
        input.unboundScoutProfileIds?.includes(documentCandidate.documentId) &&
        existingDocument && !existingDocument.tombstone &&
        existingDocument.updatedByDeviceId !== input.deviceId
      ) {
        // This decision shares the commit transaction. A preflight pull cannot
        // protect against another device claiming the name before this write.
        // The same device may replay a commit whose response was lost.
        // A broken profile still holds the name, so ask before replacing it.
        throw new ScoutProfileClaimConflictError(
          existingDocument.documentId,
          isCanonicalDocumentPayloadValid(existingDocument)
            ? (existingDocument.payload as ScoutProfileSyncPayload).scout.name
            : existingDocument.documentId
        );
      }
      const reconciliation = reconcileCanonicalDocumentCandidate(
        existingDocument,
        documentCandidate,
        input.deviceId
      );

      if (reconciliation.status === 'blocked-by-cleanup') {
        blockedByCleanup.push(reconciliation.document);
        continue;
      }
      if (reconciliation.status === 'duplicate') {
        committed.push(reconciliation.document);
        continue;
      }
      if (reconciliation.status === 'manual-conflict') {
        throw new CanonicalDocumentManualConflictError(
          reconciliation.conflictKey,
          reconciliation.reason
        );
      }

      if (reconciliation.status === 'no-op') {
        if (existingDocument) {
          const updatedAt = this.runtime.now();
          nextCursor += 1;
          const authoritativeDocument: CanonicalSyncDocument<TPayload> = {
            ...existingDocument,
            revision: existingDocument.revision + 1,
            updatedAt,
            updatedByDeviceId: input.deviceId,
          };
          workingDocuments.set(documentKey, authoritativeDocument);
          documentsToWrite.push(authoritativeDocument);
          changesToAppend.push(
            createCanonicalSyncChange(input.datasetId, nextCursor, authoritativeDocument, updatedAt)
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
      changesToAppend.push({
        ...createCanonicalSyncChange(input.datasetId, nextCursor, committedDocument, updatedAt),
        ...(existingDocument?.tombstone
          ? { rescoutAfterRevision: existingDocument.revision }
          : {}),
      });
      committed.push(committedDocument);
    }

    return {
      documentsToWrite,
      changesToAppend,
      nextCursor,
      result: {
        committed,
        ...(blockedByCleanup.length ? { blockedByCleanup } : {}),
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

function membershipMutation<TResult>(
  input: Partial<Omit<TeamDatasetMembershipMutation<TResult>, 'result'>> &
    Pick<TeamDatasetMembershipMutation<TResult>, 'result'>
): TeamDatasetMembershipMutation<TResult> {
  return {
    credentialsToWrite: input.credentialsToWrite ?? [],
    devicesToWrite: input.devicesToWrite ?? [],
    cleanupAuthorityDeviceIdsToClear: input.cleanupAuthorityDeviceIdsToClear ?? [],
    ...(input.event === undefined ? {} : { event: input.event }),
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
