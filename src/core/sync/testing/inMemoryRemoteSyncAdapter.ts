import type {
  CanonicalSyncChange,
  CanonicalSyncDocument,
  CleanupAuthorityGrant,
  CleanupCanonicalDocumentsInput,
  CleanupCanonicalDocumentsResult,
  CleanupDatasetEventRecord,
  CreateCleanupCredentialInput,
  CreateDatasetInput,
  CreateJoinCredentialInput,
  DatasetCleanupCredential,
  DatasetOperatorClient,
  DeprovisionCleanupAuthorityInput,
  DatasetHealth,
  DatasetEventRecord,
  DeviceRevocationDatasetEventRecord,
  GetJoinedDatasetOverviewInput,
  GetSubmittedRejoinRecoveryBatchInput,
  JoinedDatasetOverview,
  DatasetJoinCredential,
  JoinDatasetInput,
  JoinedDeviceIdentity,
  ListRejoinRecoveryBatchesInput,
  PitPhoto,
  PitPhotoRequest,
  PullChangesInput,
  PullChangesResult,
  PreviewRejoinRecoveryBatchInput,
  ProvisionCleanupAuthorityInput,
  PushDocumentsInput,
  PushDocumentsResult,
  ScoutRemoteSyncClient,
  PortableDatasetSnapshot,
  RejoinRecoveryBatch,
  RejoinRecoveryPreview,
  ReconsiderRejectedRejoinEntriesInput,
  RevokeJoinedDeviceInput,
  RevokeJoinedDeviceResult,
  RotateJoinCredentialInput,
  ReviewRejoinRecoveryBatchInput,
  SubmitRejoinRecoveryBatchInput,
  SharedRestoreEvent,
  TeamDataset,
} from '../types';
import {
  createSharedRestoreEvent,
  projectJoinedDatasetOverview,
  type CleanupCapabilityProjection,
} from '../datasetOverview';
import { RemoteSyncDeviceNotJoinedError, RemoteSyncDeviceRevokedError } from '../remoteSyncErrors';
import { OfficialSyncProtocol } from '../officialSyncProtocol';
import { createCanonicalDocumentKey } from '../canonicalDocumentIdentity';
import { createPortableDatasetRestorePlan } from '../portableDatasetRestorePlan';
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
  rejoinRecoveryBatches: Map<string, RejoinRecoveryBatch>;
  photos: Map<string, string>;
  cursor: number;
}

/** Lets a contract act as the team owner restoring a browser backup. */
interface InMemoryRestoreControls {
  captureSnapshot(datasetId: string, snapshotLabel: string): PortableDatasetSnapshot;
  publishRestore(snapshot: PortableDatasetSnapshot, reason?: string): SharedRestoreEvent;
}

export function createInMemoryRemoteSyncAdapter(): ScoutRemoteSyncClient &
  DatasetOperatorClient &
  InMemoryRestoreControls {
  return new InMemoryRemoteSyncAdapter();
}

class InMemoryRemoteSyncAdapter
  implements ScoutRemoteSyncClient, DatasetOperatorClient, InMemoryRestoreControls
{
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
    })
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

  async uploadPitPhoto({ datasetId, photoId, data }: PitPhoto): Promise<void> {
    const { photos } = this.requireDataset(datasetId);
    if (!photos.has(photoId)) photos.set(photoId, data);
  }

  async downloadPitPhoto({ datasetId, photoId }: PitPhotoRequest): Promise<string | undefined> {
    return this.requireDataset(datasetId).photos.get(photoId);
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
      documentCount: [...dataset.currentDocuments.values()].filter(row => !row.tombstone).length,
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

    return projectJoinedDatasetOverview({
      dataset: dataset.dataset,
      documentCount: [...dataset.currentDocuments.values()].filter(row => !row.tombstone).length,
      currentCursor: dataset.cursor,
      devices: [...dataset.devices.values()],
      cleanupCapabilities: [...dataset.cleanupCapabilities.values()],
      changes: dataset.changes,
      sharedCleanupEvents: dataset.sharedCleanupEvents,
      sharedDeviceRevocationEvents: dataset.sharedDeviceRevocationEvents,
      sharedRestoreEvents: dataset.sharedRestoreEvents,
      checkedAt: Date.now(),
    });
  }

  captureSnapshot(datasetId: string, snapshotLabel: string): PortableDatasetSnapshot {
    const { dataset, cursor, currentDocuments } = this.requireDataset(datasetId);
    return structuredClone({
      protocolVersion: 1,
      snapshotId: crypto.randomUUID(),
      snapshotLabel,
      createdAt: Date.now(),
      createdBy: { actorDeviceId: 'browser', actorDisplayName: 'Browser backup' },
      dataset,
      cursor,
      documents: [...currentDocuments.values()],
    });
  }

  publishRestore(snapshot: PortableDatasetSnapshot, reason?: string): SharedRestoreEvent {
    const { datasetId } = snapshot.dataset;
    const dataset = this.requireDataset(datasetId);
    const plan = createPortableDatasetRestorePlan({
      datasetId,
      snapshot,
      currentDocuments: [...dataset.currentDocuments.values()],
      currentCursor: dataset.cursor,
      occurredAt: Date.now(),
      eventId: crypto.randomUUID(),
      actorDeviceId: 'team-owner',
      actorDisplayName: 'Team owner',
      reason,
    });
    for (const document of plan.restoredDocuments) {
      dataset.currentDocuments.set(
        createCanonicalDocumentKey(document.documentType, document.documentId),
        document
      );
    }
    dataset.changes.push(...plan.changes);
    dataset.cursor = plan.cursor;
    const event = createSharedRestoreEvent(plan.event);
    dataset.sharedRestoreEvents.push(event);
    return event;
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
    rejoinRecoveryBatches: new Map(),
    photos: new Map(),
    cursor: 0,
  };
}
