import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  collection,
  connectFirestoreEmulator,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  where,
  writeBatch,
  type DocumentSnapshot,
  type Firestore,
} from 'firebase/firestore';
import type {
  CanonicalSyncChange,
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
  PushDocumentsInput,
  PushDocumentsResult,
  ProvisionCleanupAuthorityInput,
  RemoteSyncAdminAdapter,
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
import { FirestoreCanonicalDocumentCommitStore } from './firestoreCanonicalDocumentCommitStore';
import { FirestoreCleanupProtocolStore } from './firestoreCleanupProtocolStore';
import { FirestoreRejoinRecoveryProtocolStore } from './firestoreRejoinRecoveryProtocolStore';
import { FirestorePortableDatasetRecoveryStore } from './firestorePortableDatasetRecoveryStore';
import { FirestoreTeamDatasetMembershipStore } from './firestoreTeamDatasetMembershipStore';
import type { FirebaseRemoteSyncConfig } from './remoteSyncFirebaseConfig';
import type { ServerLocalSnapshotStore } from './serverLocalSnapshotStore';

interface FirestoreCursorMetadata {
  currentCursor?: number;
}

const DATASETS = 'datasets';
const DOCUMENTS = 'documents';
const CHANGES = 'document_changes';
const DEVICES = 'devices';
const EVENTS = 'dataset_events';
const PUBLIC_CLEANUP_DEVICES = 'public_cleanup_devices';
const SHARED_RESTORE_EVENTS = 'shared_restore_events';
const SHARED_CLEANUP_EVENTS = 'shared_cleanup_events';
const SHARED_DEVICE_REVOCATION_EVENTS = 'shared_device_revocation_events';
const METADATA = 'metadata';
const CURSOR = 'cursor';
const connectedEmulators = new Set<string>();

export function createFirebaseRemoteSyncAdapter(
  config: FirebaseRemoteSyncConfig
): RemoteSyncAdapter {
  return new FirebaseRemoteSyncAdapter(config);
}

export function createFirebaseRemoteSyncServerLocalAdapter(
  config: FirebaseRemoteSyncConfig,
  capability: FirebaseServerLocalCapability
): RemoteSyncAdminAdapter {
  return new FirebaseRemoteSyncAdapter(config, capability);
}

export interface FirebaseServerLocalCapability {
  snapshotStore: ServerLocalSnapshotStore;
}

class FirebaseRemoteSyncAdapter implements RemoteSyncAdapter {
  private readonly app: FirebaseApp;
  private readonly firestore: Firestore;
  private readonly officialSyncProtocol: OfficialSyncProtocol;

  constructor(
    config: FirebaseRemoteSyncConfig,
    private readonly serverLocalCapability?: FirebaseServerLocalCapability
  ) {
    this.app =
      getApps().find(app => app.options.projectId === config.firebase.projectId) ??
      initializeApp(config.firebase, `maneuver-remote-sync-${config.firebase.projectId}`);
    this.firestore = getFirestore(this.app);

    if (config.firestoreEmulator) {
      const emulatorKey = `${this.app.name}:${config.firestoreEmulator.host}:${config.firestoreEmulator.port}`;

      if (!connectedEmulators.has(emulatorKey)) {
        connectFirestoreEmulator(
          this.firestore,
          config.firestoreEmulator.host,
          config.firestoreEmulator.port
        );
        connectedEmulators.add(emulatorKey);
      }
    }

    this.officialSyncProtocol = new OfficialSyncProtocol(
      new FirestoreCanonicalDocumentCommitStore(this.firestore),
      new FirestoreTeamDatasetMembershipStore(this.firestore),
      new FirestoreCleanupProtocolStore(this.firestore),
      new FirestoreRejoinRecoveryProtocolStore(this.firestore),
      {
        ...(this.serverLocalCapability
          ? {
              portableDatasetRecoveryStore: new FirestorePortableDatasetRecoveryStore(
                this.firestore,
                this.serverLocalCapability.snapshotStore
              ),
            }
          : {}),
      }
    );
  }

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
    this.requireServerLocalCapability('Server-local cleanup');
    return this.officialSyncProtocol.cleanupCanonicalDocumentsServerLocal(input);
  }

  async revokeJoinedDeviceServerLocal(
    input: ServerLocalRevokeJoinedDeviceInput
  ): Promise<RevokeJoinedDeviceResult> {
    this.requireServerLocalCapability('Server-local device revocation');
    return this.officialSyncProtocol.revokeJoinedDeviceServerLocal(input);
  }

  async resetDatasetForRejoinServerLocal(
    input: ResetDatasetForRejoinServerLocalInput
  ): Promise<GlobalRejoinResetResult> {
    this.requireServerLocalCapability('Global rejoin reset');
    return this.officialSyncProtocol.resetDatasetForRejoinServerLocal(input);
  }

  async createPortableDatasetSnapshotServerLocal(
    input: CreatePortableDatasetSnapshotServerLocalInput
  ): Promise<PortableDatasetSnapshot> {
    this.requireServerLocalCapability('Portable dataset snapshot creation');
    return this.officialSyncProtocol.createPortableDatasetSnapshotServerLocal(input);
  }

  async getPortableDatasetSnapshotServerLocal(
    datasetId: string,
    snapshotId: string
  ): Promise<PortableDatasetSnapshot> {
    this.requireServerLocalCapability('Portable dataset snapshot retrieval');
    return this.officialSyncProtocol.getPortableDatasetSnapshotServerLocal(datasetId, snapshotId);
  }

  async restorePortableDatasetSnapshotServerLocal(
    input: RestorePortableDatasetSnapshotServerLocalInput
  ): Promise<ServerLocalRestoreResult> {
    this.requireServerLocalCapability('Server-local restore');
    return this.officialSyncProtocol.restorePortableDatasetSnapshotServerLocal(input);
  }

  private requireServerLocalCapability(operation: string): FirebaseServerLocalCapability {
    const isNodeServer =
      typeof window === 'undefined' &&
      typeof process !== 'undefined' &&
      process.release?.name === 'node';
    if (!this.serverLocalCapability || !isNodeServer) {
      throw new Error(
        `${operation} requires a privileged server adapter in a Node server process, not the Firebase browser adapter.`
      );
    }
    return this.serverLocalCapability;
  }

  async rotateJoinCredential(input: RotateJoinCredentialInput): Promise<DatasetJoinCredential> {
    return this.officialSyncProtocol.rotateJoinCredential(input);
  }

  async recordDatasetEvent(input: DatasetEventRecord): Promise<DatasetEventRecord> {
    await assertDatasetExists(this.firestore, input.datasetId);
    const event = structuredClone(input);
    const batch = writeBatch(this.firestore);
    batch.set(datasetEventRef(this.firestore, input.datasetId, input.eventId), event);
    if (event.eventType === 'restore') {
      batch.set(
        sharedRestoreEventRef(this.firestore, input.datasetId, input.eventId),
        createSharedRestoreEvent(event)
      );
    } else if (event.eventType === 'cleanup') {
      batch.set(sharedCleanupEventRef(this.firestore, input.datasetId, input.eventId), event);
    } else if (event.eventType === 'device-revocation') {
      batch.set(
        sharedDeviceRevocationEventRef(this.firestore, input.datasetId, input.eventId),
        event
      );
    }
    await batch.commit();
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
    this.requireServerLocalCapability('Server-local rejoin recovery review');
    return this.officialSyncProtocol.listRejoinRecoveryBatchesServerLocal(input);
  }

  async previewRejoinRecoveryBatchServerLocal<TPayload = unknown>(
    input: PreviewRejoinRecoveryBatchServerLocalInput
  ): Promise<RejoinRecoveryPreview<TPayload>> {
    this.requireServerLocalCapability('Server-local rejoin recovery review');
    return this.officialSyncProtocol.previewRejoinRecoveryBatchServerLocal<TPayload>(input);
  }

  async reviewRejoinRecoveryBatchServerLocal(
    input: ReviewRejoinRecoveryBatchServerLocalInput
  ): Promise<RejoinRecoveryBatch> {
    this.requireServerLocalCapability('Server-local rejoin recovery review');
    return this.officialSyncProtocol.reviewRejoinRecoveryBatchServerLocal(input);
  }

  async reconsiderRejectedRejoinEntriesServerLocal(
    input: ReconsiderRejectedRejoinEntriesServerLocalInput
  ): Promise<RejoinRecoveryBatch> {
    this.requireServerLocalCapability('Server-local rejoin recovery review');
    return this.officialSyncProtocol.reconsiderRejectedRejoinEntriesServerLocal(input);
  }

  async pullChanges<TPayload = unknown>(
    input: PullChangesInput
  ): Promise<PullChangesResult<TPayload>> {
    await assertJoinedDevice(this.firestore, input.datasetId, input.deviceId);
    const pageSize = input.pageSize ?? 100;
    const cursorSnapshot = await getDoc(cursorRef(this.firestore, input.datasetId));
    const publishedCursor =
      (cursorSnapshot.data() as FirestoreCursorMetadata | undefined)?.currentCursor ?? 0;
    if (publishedCursor <= input.afterCursor) {
      return {
        changes: [],
        nextCursor: input.afterCursor,
        hasMore: false,
      };
    }
    const changesQuery = query(
      collection(datasetRef(this.firestore, input.datasetId), CHANGES),
      where('cursor', '>', input.afterCursor),
      where('cursor', '<=', publishedCursor),
      orderBy('cursor', 'asc'),
      limit(pageSize + 1)
    );
    const snapshot = await getDocs(changesQuery);
    const changes = snapshot.docs
      .slice(0, pageSize)
      .map(changeDocument => changeDocument.data() as CanonicalSyncChange<TPayload>);
    const lastChange = changes.at(-1);

    return {
      changes,
      nextCursor: lastChange?.cursor ?? input.afterCursor,
      hasMore: snapshot.docs.length > pageSize,
    };
  }

  async getDatasetHealth(datasetId: string): Promise<DatasetHealth> {
    await assertDatasetExists(this.firestore, datasetId);

    const [documentCount, deviceCount, cursorSnapshot] = await Promise.all([
      getCountFromServer(collection(datasetRef(this.firestore, datasetId), DOCUMENTS)),
      getCountFromServer(collection(datasetRef(this.firestore, datasetId), DEVICES)),
      getDoc(cursorRef(this.firestore, datasetId)),
    ]);
    const cursorMetadata = cursorSnapshot.data() as FirestoreCursorMetadata | undefined;

    return {
      datasetId,
      documentCount: documentCount.data().count,
      deviceCount: deviceCount.data().count,
      currentCursor: cursorMetadata?.currentCursor ?? 0,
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
    await assertJoinedDevice(this.firestore, input.datasetId, input.deviceId);

    const [
      datasetSnapshot,
      documentCount,
      cursorSnapshot,
      latestChanges,
      deviceSnapshots,
      cleanupCapabilitySnapshots,
      sharedCleanupEventSnapshots,
      sharedDeviceRevocationEventSnapshots,
      sharedRestoreEventSnapshots,
    ] = await Promise.all([
      getDoc(datasetRef(this.firestore, input.datasetId)),
      getCountFromServer(collection(datasetRef(this.firestore, input.datasetId), DOCUMENTS)),
      getDoc(cursorRef(this.firestore, input.datasetId)),
      getDocs(
        query(
          collection(datasetRef(this.firestore, input.datasetId), CHANGES),
          orderBy('cursor', 'desc'),
          limit(1)
        )
      ),
      getDocs(collection(datasetRef(this.firestore, input.datasetId), DEVICES)),
      getDocs(collection(datasetRef(this.firestore, input.datasetId), PUBLIC_CLEANUP_DEVICES)),
      getDocs(collection(datasetRef(this.firestore, input.datasetId), SHARED_CLEANUP_EVENTS)),
      getDocs(
        collection(datasetRef(this.firestore, input.datasetId), SHARED_DEVICE_REVOCATION_EVENTS)
      ),
      getDocs(collection(datasetRef(this.firestore, input.datasetId), SHARED_RESTORE_EVENTS)),
    ]);
    const dataset = datasetSnapshot.data() as TeamDataset;
    const cursorMetadata = cursorSnapshot.data() as FirestoreCursorMetadata | undefined;
    const latestChange = latestChanges.docs[0]?.data() as CanonicalSyncChange | undefined;
    const cleanupCapableDevices = selectCleanupCapableDevices(
      deviceSnapshots.docs.map(snapshot => snapshot.data() as JoinedDeviceIdentity),
      cleanupCapabilitySnapshots.docs.map(
        snapshot => snapshot.data() as CleanupCapabilityProjection
      )
    );
    const recentRestoreEvents = selectRecentRestoreEvents(
      sharedRestoreEventSnapshots.docs.map(snapshot => snapshot.data() as SharedRestoreEvent)
    );
    const recentCleanupEvents = selectRecentCleanupEvents(
      sharedCleanupEventSnapshots.docs.map(snapshot => snapshot.data() as CleanupDatasetEventRecord)
    );
    const recentDeviceRevocationEvents = selectRecentDeviceRevocationEvents(
      sharedDeviceRevocationEventSnapshots.docs.map(
        snapshot => snapshot.data() as DeviceRevocationDatasetEventRecord
      )
    );
    const joinedDeviceCount = deviceSnapshots.docs
      .map(snapshot => snapshot.data() as JoinedDeviceIdentity)
      .filter(identity => identity.revokedAt === undefined).length;

    return {
      datasetId: input.datasetId,
      summary: {
        documentCount: documentCount.data().count,
        joinedDeviceCount,
        currentCursor: cursorMetadata?.currentCursor ?? 0,
        createdAt: dataset.createdAt,
        lastChangedAt: latestChange?.changedAt,
      },
      joinedDevices: deviceSnapshots.docs
        .map(snapshot => snapshot.data() as JoinedDeviceIdentity)
        .filter(identity => identity.revokedAt === undefined)
        .map(identity => ({ deviceId: identity.deviceId, displayName: identity.displayName }))
        .sort((left, right) => left.displayName.localeCompare(right.displayName)),
      cleanupCapableDevices,
      recentCleanupEvents,
      recentDeviceRevocationEvents,
      recentRestoreEvents,
      checkedAt: Date.now(),
    };
  }
}

function datasetRef(firestore: Firestore, datasetId: string) {
  return doc(firestore, DATASETS, datasetId);
}

function cursorRef(firestore: Firestore, datasetId: string) {
  return doc(datasetRef(firestore, datasetId), METADATA, CURSOR);
}

function deviceRef(firestore: Firestore, datasetId: string, deviceId: string) {
  return doc(datasetRef(firestore, datasetId), DEVICES, deviceId);
}

function datasetEventRef(firestore: Firestore, datasetId: string, eventId: string) {
  return doc(datasetRef(firestore, datasetId), EVENTS, eventId);
}

function sharedRestoreEventRef(firestore: Firestore, datasetId: string, eventId: string) {
  return doc(datasetRef(firestore, datasetId), SHARED_RESTORE_EVENTS, eventId);
}

function sharedCleanupEventRef(firestore: Firestore, datasetId: string, eventId: string) {
  return doc(datasetRef(firestore, datasetId), SHARED_CLEANUP_EVENTS, eventId);
}

function sharedDeviceRevocationEventRef(firestore: Firestore, datasetId: string, eventId: string) {
  return doc(datasetRef(firestore, datasetId), SHARED_DEVICE_REVOCATION_EVENTS, eventId);
}

async function assertDatasetExists(firestore: Firestore, datasetId: string): Promise<void> {
  const snapshot = await getDoc(datasetRef(firestore, datasetId));

  if (!snapshot.exists()) {
    throw new Error(`Remote sync dataset not found: ${datasetId}`);
  }
}

async function assertJoinedDevice(
  firestore: Firestore,
  datasetId: string,
  deviceId: string
): Promise<JoinedDeviceIdentity> {
  const snapshot = await getDoc(deviceRef(firestore, datasetId, deviceId));

  return assertJoinedDeviceSnapshot(snapshot, datasetId, deviceId);
}

function assertJoinedDeviceSnapshot(
  snapshot: DocumentSnapshot,
  datasetId: string,
  deviceId: string
): JoinedDeviceIdentity {
  if (!snapshot.exists()) {
    throw new RemoteSyncDeviceNotJoinedError(datasetId, deviceId);
  }

  const identity = snapshot.data() as JoinedDeviceIdentity;

  if (identity.revokedAt !== undefined) {
    throw new RemoteSyncDeviceRevokedError(datasetId, deviceId);
  }

  return identity;
}
