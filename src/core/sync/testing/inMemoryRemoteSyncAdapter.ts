import type {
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
  DeprovisionCleanupAuthorityInput,
  DatasetHealth,
  DatasetEventRecord,
  DeviceRevocationDatasetEventRecord,
  GetJoinedDatasetOverviewInput,
  GetSubmittedRejoinRecoveryBatchInput,
  GlobalRejoinResetResult,
  JoinedDatasetOverview,
  DatasetJoinCredential,
  JoinDatasetInput,
  JoinedDeviceIdentity,
  ListRejoinRecoveryBatchesInput,
  ListRejoinRecoveryBatchesServerLocalInput,
  PullChangesInput,
  PullChangesResult,
  PortableDatasetSnapshot,
  PreviewRejoinRecoveryBatchInput,
  PreviewRejoinRecoveryBatchServerLocalInput,
  ProvisionCleanupAuthorityInput,
  PushDocumentsInput,
  PushDocumentsResult,
  RemoteSyncAdapter,
  RejoinRecoveryBatch,
  RejoinRecoveryPreview,
  ReconsiderRejectedRejoinEntriesInput,
  ReconsiderRejectedRejoinEntriesServerLocalInput,
  ResetDatasetForRejoinServerLocalInput,
  RevokeJoinedDeviceInput,
  RevokeJoinedDeviceResult,
  RestorePortableDatasetSnapshotServerLocalInput,
  RotateJoinCredentialInput,
  ServerLocalCleanupCanonicalDocumentsInput,
  ServerLocalRevokeJoinedDeviceInput,
  ServerLocalRestoreResult,
  ReviewRejoinRecoveryBatchInput,
  ReviewRejoinRecoveryBatchServerLocalInput,
  SubmitRejoinRecoveryBatchInput,
  SharedRestoreEvent,
  TeamDataset,
} from '../types';
import {
  createSharedRestoreEvent,
  selectCleanupCapableDevices,
  selectRecentCleanupEvents,
  selectRecentDeviceRevocationEvents,
  selectRecentRestoreEvents,
  type CleanupCapabilityProjection,
} from '../datasetOverview';
import { RemoteSyncDeviceNotJoinedError, RemoteSyncDeviceRevokedError } from '../remoteSyncErrors';
import { OfficialSyncProtocol } from '../officialSyncProtocol';
import {
  InMemoryCanonicalDocumentCommitStore,
  type InMemoryCanonicalDocumentCommitDataset,
} from './inMemoryCanonicalDocumentCommitStore';
import {
  InMemoryCleanupProtocolStore,
  type InMemoryCleanupProtocolDataset,
} from './inMemoryCleanupProtocolStore';
import {
  InMemoryRejoinRecoveryProtocolStore,
  type InMemoryRejoinRecoveryProtocolDataset,
} from './inMemoryRejoinRecoveryProtocolStore';
import { InMemoryPortableDatasetRecoveryStore } from './inMemoryPortableDatasetRecoveryStore';
import {
  InMemoryTeamDatasetMembershipStore,
  type InMemoryStoredCredential,
} from './inMemoryTeamDatasetMembershipStore';

interface InMemoryDatasetState
  extends
    InMemoryCanonicalDocumentCommitDataset,
    InMemoryCleanupProtocolDataset,
    InMemoryRejoinRecoveryProtocolDataset {
  dataset: TeamDataset;
  currentDocuments: Map<string, CanonicalSyncDocument>;
  changes: CanonicalSyncChange[];
  credentials: Map<string, InMemoryStoredCredential>;
  devices: Map<string, JoinedDeviceIdentity>;
  events: DatasetEventRecord[];
  cleanupCapabilities: Map<string, CleanupCapabilityProjection>;
  sharedRestoreEvents: SharedRestoreEvent[];
  sharedCleanupEvents: CleanupDatasetEventRecord[];
  sharedDeviceRevocationEvents: DeviceRevocationDatasetEventRecord[];
  snapshots: Map<string, PortableDatasetSnapshot>;
  rejoinRecoveryBatches: Map<string, RejoinRecoveryBatch>;
  cursor: number;
}

export function createInMemoryRemoteSyncAdapter(): RemoteSyncAdapter {
  return new InMemoryRemoteSyncAdapter();
}

class InMemoryRemoteSyncAdapter implements RemoteSyncAdapter {
  private readonly datasets = new Map<string, InMemoryDatasetState>();
  private readonly officialSyncProtocol = new OfficialSyncProtocol(
    new InMemoryCanonicalDocumentCommitStore(datasetId => this.requireDataset(datasetId)),
    new InMemoryTeamDatasetMembershipStore({
      loadDataset: datasetId => this.datasets.get(datasetId),
      createDataset: dataset => {
        this.datasets.set(dataset.datasetId, createEmptyDatasetState(dataset));
      },
      clearCleanupAuthority: (datasetId, deviceIds) => {
        const dataset = this.requireDataset(datasetId);
        for (const deviceId of deviceIds) {
          dataset.cleanupCapabilities.delete(deviceId);
        }
      },
    }),
    new InMemoryCleanupProtocolStore({
      loadDataset: datasetId => this.datasets.get(datasetId),
    }),
    new InMemoryRejoinRecoveryProtocolStore({
      loadDataset: datasetId => this.datasets.get(datasetId),
    }),
    {
      portableDatasetRecoveryStore: new InMemoryPortableDatasetRecoveryStore({
        loadDataset: datasetId => this.datasets.get(datasetId),
        createDataset: dataset => {
          const state = createEmptyDatasetState(dataset);
          this.datasets.set(dataset.datasetId, state);
          return state;
        },
      }),
    }
  );

  async createDataset(input: CreateDatasetInput): Promise<TeamDataset> {
    return this.officialSyncProtocol.createDataset(input);
  }

  async createJoinCredential(input: CreateJoinCredentialInput): Promise<DatasetJoinCredential> {
    return this.officialSyncProtocol.createJoinCredential(input);
  }

  async createCleanupCredential(
    input: CreateCleanupCredentialInput
  ): Promise<DatasetCleanupCredential> {
    return this.officialSyncProtocol.createCleanupCredential(input);
  }

  async provisionCleanupAuthority(
    input: ProvisionCleanupAuthorityInput
  ): Promise<CleanupAuthorityGrant> {
    return this.officialSyncProtocol.provisionCleanupAuthority(input);
  }

  async deprovisionCleanupAuthority(input: DeprovisionCleanupAuthorityInput): Promise<void> {
    return this.officialSyncProtocol.deprovisionCleanupAuthority(input);
  }

  async revokeJoinedDevice(input: RevokeJoinedDeviceInput): Promise<RevokeJoinedDeviceResult> {
    return this.officialSyncProtocol.revokeJoinedDevice(input);
  }

  async cleanupCanonicalDocuments(
    input: CleanupCanonicalDocumentsInput
  ): Promise<CleanupCanonicalDocumentsResult> {
    return this.officialSyncProtocol.cleanupCanonicalDocuments(input);
  }

  async cleanupCanonicalDocumentsServerLocal(
    input: ServerLocalCleanupCanonicalDocumentsInput
  ): Promise<CleanupCanonicalDocumentsResult> {
    return this.officialSyncProtocol.cleanupCanonicalDocumentsServerLocal(input);
  }

  async revokeJoinedDeviceServerLocal(
    input: ServerLocalRevokeJoinedDeviceInput
  ): Promise<RevokeJoinedDeviceResult> {
    return this.officialSyncProtocol.revokeJoinedDeviceServerLocal(input);
  }

  async resetDatasetForRejoinServerLocal(
    input: ResetDatasetForRejoinServerLocalInput
  ): Promise<GlobalRejoinResetResult> {
    return this.officialSyncProtocol.resetDatasetForRejoinServerLocal(input);
  }

  async createPortableDatasetSnapshotServerLocal(
    input: CreatePortableDatasetSnapshotServerLocalInput
  ): Promise<PortableDatasetSnapshot> {
    return this.officialSyncProtocol.createPortableDatasetSnapshotServerLocal(input);
  }

  async getPortableDatasetSnapshotServerLocal(
    datasetId: string,
    snapshotId: string
  ): Promise<PortableDatasetSnapshot> {
    return this.officialSyncProtocol.getPortableDatasetSnapshotServerLocal(datasetId, snapshotId);
  }

  async restorePortableDatasetSnapshotServerLocal(
    input: RestorePortableDatasetSnapshotServerLocalInput
  ): Promise<ServerLocalRestoreResult> {
    return this.officialSyncProtocol.restorePortableDatasetSnapshotServerLocal(input);
  }

  async rotateJoinCredential(input: RotateJoinCredentialInput): Promise<DatasetJoinCredential> {
    return this.officialSyncProtocol.rotateJoinCredential(input);
  }

  async recordDatasetEvent(input: DatasetEventRecord): Promise<DatasetEventRecord> {
    const dataset = this.requireDataset(input.datasetId);
    const event = structuredClone(input);
    dataset.events.push(event);
    if (event.eventType === 'restore') {
      dataset.sharedRestoreEvents.push(createSharedRestoreEvent(event));
    } else if (event.eventType === 'cleanup') {
      dataset.sharedCleanupEvents.push(event);
    } else if (event.eventType === 'device-revocation') {
      dataset.sharedDeviceRevocationEvents.push(event);
    }
    return event;
  }

  async joinDataset(input: JoinDatasetInput): Promise<JoinedDeviceIdentity> {
    return this.officialSyncProtocol.joinDataset(input);
  }

  async pushDocuments<TPayload = unknown>(
    input: PushDocumentsInput<TPayload>
  ): Promise<PushDocumentsResult<TPayload>> {
    return this.officialSyncProtocol.pushDocuments(input);
  }

  async submitRejoinRecoveryBatch<TPayload = unknown>(
    input: SubmitRejoinRecoveryBatchInput<TPayload>
  ): Promise<RejoinRecoveryBatch<TPayload>> {
    return this.officialSyncProtocol.submitRejoinRecoveryBatch(input);
  }

  async getSubmittedRejoinRecoveryBatch<TPayload = unknown>(
    input: GetSubmittedRejoinRecoveryBatchInput
  ): Promise<RejoinRecoveryBatch<TPayload>> {
    return this.officialSyncProtocol.getSubmittedRejoinRecoveryBatch<TPayload>(input);
  }

  async listRejoinRecoveryBatches(
    input: ListRejoinRecoveryBatchesInput
  ): Promise<RejoinRecoveryBatch[]> {
    return this.officialSyncProtocol.listRejoinRecoveryBatches(input);
  }

  async previewRejoinRecoveryBatch<TPayload = unknown>(
    input: PreviewRejoinRecoveryBatchInput
  ): Promise<RejoinRecoveryPreview<TPayload>> {
    return this.officialSyncProtocol.previewRejoinRecoveryBatch<TPayload>(input);
  }

  async reviewRejoinRecoveryBatch(
    input: ReviewRejoinRecoveryBatchInput
  ): Promise<RejoinRecoveryBatch> {
    return this.officialSyncProtocol.reviewRejoinRecoveryBatch(input);
  }

  async reconsiderRejectedRejoinEntries(
    input: ReconsiderRejectedRejoinEntriesInput
  ): Promise<RejoinRecoveryBatch> {
    return this.officialSyncProtocol.reconsiderRejectedRejoinEntries(input);
  }

  async listRejoinRecoveryBatchesServerLocal(
    input: ListRejoinRecoveryBatchesServerLocalInput
  ): Promise<RejoinRecoveryBatch[]> {
    return this.officialSyncProtocol.listRejoinRecoveryBatchesServerLocal(input);
  }

  async previewRejoinRecoveryBatchServerLocal<TPayload = unknown>(
    input: PreviewRejoinRecoveryBatchServerLocalInput
  ): Promise<RejoinRecoveryPreview<TPayload>> {
    return this.officialSyncProtocol.previewRejoinRecoveryBatchServerLocal<TPayload>(input);
  }

  async reviewRejoinRecoveryBatchServerLocal(
    input: ReviewRejoinRecoveryBatchServerLocalInput
  ): Promise<RejoinRecoveryBatch> {
    return this.officialSyncProtocol.reviewRejoinRecoveryBatchServerLocal(input);
  }

  async reconsiderRejectedRejoinEntriesServerLocal(
    input: ReconsiderRejectedRejoinEntriesServerLocalInput
  ): Promise<RejoinRecoveryBatch> {
    return this.officialSyncProtocol.reconsiderRejectedRejoinEntriesServerLocal(input);
  }

  async pullChanges<TPayload = unknown>(
    input: PullChangesInput
  ): Promise<PullChangesResult<TPayload>> {
    const dataset = this.requireDataset(input.datasetId);
    const device = dataset.devices.get(input.deviceId);
    if (!device) {
      throw new RemoteSyncDeviceNotJoinedError(input.datasetId, input.deviceId);
    }
    if (device.revokedAt !== undefined) {
      throw new RemoteSyncDeviceRevokedError(input.datasetId, input.deviceId);
    }
    const pageSize = input.pageSize ?? 100;
    const matchingChanges = dataset.changes.filter(change => change.cursor > input.afterCursor);
    const changes = structuredClone(
      matchingChanges.slice(0, pageSize)
    ) as CanonicalSyncChange<TPayload>[];
    const lastChange = changes.at(-1);

    return {
      changes,
      nextCursor: lastChange?.cursor ?? input.afterCursor,
      hasMore: matchingChanges.length > pageSize,
    };
  }

  async getDatasetHealth(datasetId: string): Promise<DatasetHealth> {
    const dataset = this.requireDataset(datasetId);

    return {
      datasetId,
      documentCount: dataset.currentDocuments.size,
      deviceCount: dataset.devices.size,
      currentCursor: dataset.cursor,
      queueHealth: {
        state: 'idle',
        pendingWrites: 0,
      },
      checkedAt: Date.now(),
    };
  }

  async getJoinedDatasetOverview(
    input: GetJoinedDatasetOverviewInput
  ): Promise<JoinedDatasetOverview> {
    const dataset = this.requireDataset(input.datasetId);
    const device = dataset.devices.get(input.deviceId);

    if (!device || device.revokedAt !== undefined) {
      throw new Error(`Remote sync device is not joined to dataset ${input.datasetId}.`);
    }

    return {
      datasetId: input.datasetId,
      summary: {
        documentCount: dataset.currentDocuments.size,
        joinedDeviceCount: [...dataset.devices.values()].filter(
          identity => identity.revokedAt === undefined
        ).length,
        currentCursor: dataset.cursor,
        createdAt: dataset.dataset.createdAt,
        lastChangedAt: dataset.changes.at(-1)?.changedAt,
      },
      joinedDevices: [...dataset.devices.values()]
        .filter(identity => identity.revokedAt === undefined)
        .map(identity => ({ deviceId: identity.deviceId, displayName: identity.displayName }))
        .sort((left, right) => left.displayName.localeCompare(right.displayName)),
      cleanupCapableDevices: selectCleanupCapableDevices(
        [...dataset.devices.values()],
        [...dataset.cleanupCapabilities.values()]
      ),
      recentCleanupEvents: selectRecentCleanupEvents(dataset.sharedCleanupEvents),
      recentDeviceRevocationEvents: selectRecentDeviceRevocationEvents(
        dataset.sharedDeviceRevocationEvents
      ),
      recentRestoreEvents: selectRecentRestoreEvents(dataset.sharedRestoreEvents),
      checkedAt: Date.now(),
    };
  }

  private requireDataset(datasetId: string): InMemoryDatasetState {
    const dataset = this.datasets.get(datasetId);

    if (!dataset) {
      throw new Error(`Remote sync dataset not found: ${datasetId}`);
    }

    return dataset;
  }
}

function createEmptyDatasetState(dataset: TeamDataset): InMemoryDatasetState {
  return {
    dataset,
    currentDocuments: new Map(),
    changes: [],
    credentials: new Map(),
    devices: new Map(),
    events: [],
    cleanupCapabilities: new Map(),
    sharedRestoreEvents: [],
    sharedCleanupEvents: [],
    sharedDeviceRevocationEvents: [],
    snapshots: new Map(),
    rejoinRecoveryBatches: new Map(),
    cursor: 0,
  };
}
