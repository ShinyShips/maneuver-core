import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signOut, type Auth } from 'firebase/auth';
import {
  connectFirestoreEmulator,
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
  CleanupDeviceClient,
  CleanupDatasetEventRecord,
  CreatePortableDatasetSnapshotServerLocalInput,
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
  PortableDatasetSnapshotSummary,
  PreviewRejoinRecoveryBatchInput,
  PreviewRejoinRecoveryBatchServerLocalInput,
  PushDocumentsInput,
  PushDocumentsResult,
  ProvisionCleanupAuthorityInput,
  ScoutRemoteSyncClient,
  ServerLocalRecoveryClient,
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
  projectJoinedDatasetOverview,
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
import { FirebaseAuthenticatedAccess, isPermissionDenied } from './firebaseAuthenticatedAccess';
import {
  canonicalDocumentsCollection,
  changesCollection,
  cursorRef,
  datasetEventRef,
  datasetRef,
  deviceRef,
  devicesCollection,
  fromFirestoreCanonicalChange,
  publicCleanupDevicesCollection,
  sharedCleanupEventRef,
  sharedCleanupEventsCollection,
  sharedDeviceRevocationEventRef,
  sharedDeviceRevocationEventsCollection,
  sharedRestoreEventRef,
  sharedRestoreEventsCollection,
  type FirestoreCursorMetadata,
} from './firestoreDatasetContext';

const connectedEmulators = new Set<string>();
const connectedAuthEmulators = new Set<string>();
const JOINED_FIRESTORE_DESTRUCTIVE_ITEM_LIMIT = 5;
const SERVER_LOCAL_FIRESTORE_DESTRUCTIVE_ITEM_LIMIT = 200;

export function createFirebaseScoutRemoteSyncClient(
  config: FirebaseRemoteSyncConfig
): ScoutRemoteSyncClient {
  return createScoutRemoteSyncClientFacade(new FirebaseRemoteSyncAdapter(config, 'scout'));
}

export function createFirebaseCleanupDeviceClient(
  config: FirebaseRemoteSyncConfig
): CleanupDeviceClient {
  return createCleanupDeviceClientFacade(new FirebaseRemoteSyncAdapter(config, 'scout'));
}

export async function disconnectFirebaseScoutRemoteSyncSession(
  config: FirebaseRemoteSyncConfig
): Promise<void> {
  const appName = config.appName ?? `maneuver-remote-sync-scout-${config.firebase.projectId}`;
  const app = getApps().find(candidate => candidate.name === appName);
  if (!app) return;

  await signOut(getAuth(app));
}

export function createFirebaseDatasetOperatorClient(
  config: FirebaseRemoteSyncConfig
): DatasetOperatorClient {
  return createDatasetOperatorClientFacade(new FirebaseRemoteSyncAdapter(config, 'operator'));
}

export function createFirebaseServerLocalRecoveryClient(
  config: FirebaseRemoteSyncConfig,
  capability: FirebaseServerLocalCapability
): ServerLocalRecoveryClient {
  return createServerLocalRecoveryClientFacade(
    new FirebaseRemoteSyncAdapter(config, 'server-local', capability)
  );
}

export interface FirebaseServerLocalCapability {
  snapshotStore: ServerLocalSnapshotStore;
  /** Existing Firebase Auth UID that owns a dataset restored into an absent target. */
  restoreOwnerUid?: string;
}

function createScoutRemoteSyncClientFacade(
  implementation: FirebaseRemoteSyncAdapter
): ScoutRemoteSyncClient {
  return {
    joinDataset: input => implementation.joinDataset(input),
    pushDocuments: input => implementation.pushDocuments(input),
    pullChanges: input => implementation.pullChanges(input),
    submitRejoinRecoveryBatch: input => implementation.submitRejoinRecoveryBatch(input),
    getSubmittedRejoinRecoveryBatch: input => implementation.getSubmittedRejoinRecoveryBatch(input),
    getDatasetHealth: datasetId => implementation.getDatasetHealth(datasetId),
    getJoinedDatasetOverview: input => implementation.getJoinedDatasetOverview(input),
    provisionCleanupAuthority: input => implementation.provisionCleanupAuthority(input),
    deprovisionCleanupAuthority: input => implementation.deprovisionCleanupAuthority(input),
    revokeJoinedDevice: input => implementation.revokeJoinedDevice(input),
    cleanupCanonicalDocuments: input => implementation.cleanupCanonicalDocuments(input),
    listRejoinRecoveryBatches: input => implementation.listRejoinRecoveryBatches(input),
    previewRejoinRecoveryBatch: input => implementation.previewRejoinRecoveryBatch(input),
    reviewRejoinRecoveryBatch: input => implementation.reviewRejoinRecoveryBatch(input),
    reconsiderRejectedRejoinEntries: input => implementation.reconsiderRejectedRejoinEntries(input),
  };
}

function createCleanupDeviceClientFacade(
  implementation: FirebaseRemoteSyncAdapter
): CleanupDeviceClient {
  return {
    provisionCleanupAuthority: input => implementation.provisionCleanupAuthority(input),
    deprovisionCleanupAuthority: input => implementation.deprovisionCleanupAuthority(input),
    revokeJoinedDevice: input => implementation.revokeJoinedDevice(input),
    cleanupCanonicalDocuments: input => implementation.cleanupCanonicalDocuments(input),
    listRejoinRecoveryBatches: input => implementation.listRejoinRecoveryBatches(input),
    previewRejoinRecoveryBatch: input => implementation.previewRejoinRecoveryBatch(input),
    reviewRejoinRecoveryBatch: input => implementation.reviewRejoinRecoveryBatch(input),
    reconsiderRejectedRejoinEntries: input => implementation.reconsiderRejectedRejoinEntries(input),
  };
}

function createDatasetOperatorClientFacade(
  implementation: FirebaseRemoteSyncAdapter
): DatasetOperatorClient {
  return {
    createDataset: input => implementation.createDataset(input),
    createJoinCredential: input => implementation.createJoinCredential(input),
    createCleanupCredential: input => implementation.createCleanupCredential(input),
    rotateJoinCredential: input => implementation.rotateJoinCredential(input),
    recordDatasetEvent: input => implementation.recordDatasetEvent(input),
    getDatasetHealth: datasetId => implementation.getDatasetHealth(datasetId),
  };
}

function createServerLocalRecoveryClientFacade(
  implementation: FirebaseRemoteSyncAdapter
): ServerLocalRecoveryClient {
  return {
    cleanupCanonicalDocumentsServerLocal: input =>
      implementation.cleanupCanonicalDocumentsServerLocal(input),
    revokeJoinedDeviceServerLocal: input => implementation.revokeJoinedDeviceServerLocal(input),
    resetDatasetForRejoinServerLocal: input =>
      implementation.resetDatasetForRejoinServerLocal(input),
    listRejoinRecoveryBatchesServerLocal: input =>
      implementation.listRejoinRecoveryBatchesServerLocal(input),
    previewRejoinRecoveryBatchServerLocal: input =>
      implementation.previewRejoinRecoveryBatchServerLocal(input),
    reviewRejoinRecoveryBatchServerLocal: input =>
      implementation.reviewRejoinRecoveryBatchServerLocal(input),
    reconsiderRejectedRejoinEntriesServerLocal: input =>
      implementation.reconsiderRejectedRejoinEntriesServerLocal(input),
    createPortableDatasetSnapshotServerLocal: input =>
      implementation.createPortableDatasetSnapshotServerLocal(input),
    listPortableDatasetSnapshotsServerLocal: datasetId =>
      implementation.listPortableDatasetSnapshotsServerLocal(datasetId),
    getPortableDatasetSnapshotServerLocal: (datasetId, snapshotId) =>
      implementation.getPortableDatasetSnapshotServerLocal(datasetId, snapshotId),
    restorePortableDatasetSnapshotServerLocal: input =>
      implementation.restorePortableDatasetSnapshotServerLocal(input),
    getDatasetHealth: datasetId => implementation.getDatasetHealth(datasetId),
  };
}

class FirebaseRemoteSyncAdapter
  implements ScoutRemoteSyncClient, DatasetOperatorClient, ServerLocalRecoveryClient
{
  private readonly app: FirebaseApp;
  private readonly auth: Auth;
  private readonly firestore: Firestore;
  private readonly authenticatedAccess: FirebaseAuthenticatedAccess;
  private readonly officialSyncProtocol: OfficialSyncProtocol;

  constructor(
    config: FirebaseRemoteSyncConfig,
    clientKind: 'scout' | 'operator' | 'server-local',
    private readonly serverLocalCapability?: FirebaseServerLocalCapability
  ) {
    const appName =
      config.appName ?? `maneuver-remote-sync-${clientKind}-${config.firebase.projectId}`;
    this.app =
      getApps().find(app => app.name === appName) ?? initializeApp(config.firebase, appName);
    this.auth = getAuth(this.app);
    this.firestore = getFirestore(this.app);

    if (config.authEmulator) {
      const emulatorKey = `${this.app.name}:${config.authEmulator.host}:${config.authEmulator.port}`;

      if (!connectedAuthEmulators.has(emulatorKey)) {
        connectAuthEmulator(
          this.auth,
          `http://${config.authEmulator.host}:${config.authEmulator.port}`,
          { disableWarnings: true }
        );
        connectedAuthEmulators.add(emulatorKey);
      }
    }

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

    this.authenticatedAccess = new FirebaseAuthenticatedAccess(this.auth, this.firestore);

    this.officialSyncProtocol = new OfficialSyncProtocol(
      new FirestoreCanonicalDocumentCommitStore(this.firestore),
      new FirestoreTeamDatasetMembershipStore(this.firestore),
      new FirestoreCleanupProtocolStore(this.firestore, this.auth),
      new FirestoreRejoinRecoveryProtocolStore(this.firestore),
      {
        ...(this.serverLocalCapability
          ? {
              portableDatasetRecoveryStore: new FirestorePortableDatasetRecoveryStore(
                this.firestore,
                this.serverLocalCapability.snapshotStore,
                this.serverLocalCapability.restoreOwnerUid
              ),
            }
          : {}),
      }
    );
  }

  async createDataset(input: CreateDatasetInput): Promise<TeamDataset> {
    return this.authenticatedAccess.createDataset(input);
  }

  async createJoinCredential(input: CreateJoinCredentialInput): Promise<DatasetJoinCredential> {
    return this.authenticatedAccess.createJoinCredential(input);
  }

  async createCleanupCredential(
    input: CreateCleanupCredentialInput
  ): Promise<DatasetCleanupCredential> {
    return this.authenticatedAccess.createCleanupCredential(input);
  }

  async provisionCleanupAuthority(
    input: ProvisionCleanupAuthorityInput
  ): Promise<CleanupAuthorityGrant> {
    return this.authenticatedAccess.provisionCleanupAuthority(input);
  }

  async deprovisionCleanupAuthority(input: DeprovisionCleanupAuthorityInput): Promise<void> {
    return this.authenticatedAccess.deprovisionCleanupAuthority(input);
  }

  async revokeJoinedDevice(input: RevokeJoinedDeviceInput): Promise<RevokeJoinedDeviceResult> {
    return this.officialSyncProtocol.revokeJoinedDevice(input);
  }

  async cleanupCanonicalDocuments(
    input: CleanupCanonicalDocumentsInput
  ): Promise<CleanupCanonicalDocumentsResult> {
    assertDestructiveItemLimit(
      input.targets.length,
      JOINED_FIRESTORE_DESTRUCTIVE_ITEM_LIMIT,
      'Joined-device Firebase cleanup targets'
    );
    return this.officialSyncProtocol.cleanupCanonicalDocuments(input);
  }

  async cleanupCanonicalDocumentsServerLocal(
    input: ServerLocalCleanupCanonicalDocumentsInput
  ): Promise<CleanupCanonicalDocumentsResult> {
    this.requireServerLocalCapability('Server-local cleanup');
    assertDestructiveItemLimit(
      input.targets.length,
      SERVER_LOCAL_FIRESTORE_DESTRUCTIVE_ITEM_LIMIT,
      'Server-local Firebase cleanup targets'
    );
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

  async listPortableDatasetSnapshotsServerLocal(
    datasetId: string
  ): Promise<PortableDatasetSnapshotSummary[]> {
    this.requireServerLocalCapability('Portable dataset snapshot listing');
    return this.officialSyncProtocol.listPortableDatasetSnapshotsServerLocal(datasetId);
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
    return this.authenticatedAccess.rotateJoinCredential(input);
  }

  async recordDatasetEvent(input: DatasetEventRecord): Promise<DatasetEventRecord> {
    await this.authenticatedAccess.assertDatasetOperator(
      input.datasetId,
      'Dataset event recording'
    );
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
    return this.authenticatedAccess.joinDataset(input);
  }

  async pushDocuments<TPayload = unknown>(
    input: PushDocumentsInput<TPayload>
  ): Promise<PushDocumentsResult<TPayload>> {
    // Keep revoked-device behavior deterministic even though Firestore correctly blocks the
    // revoked member from reading the cursor and Canonical collections used by the transaction.
    // The transaction still performs its own authoritative membership check after this UX
    // preflight, so a concurrent revocation cannot authorize a write.
    await assertJoinedDevice(this.firestore, input.datasetId, input.deviceId);

    if (input.documents.length === 0) {
      return this.officialSyncProtocol.pushDocuments(input);
    }

    const documentKeys = new Set<string>();
    for (const document of input.documents) {
      const documentKey = `${document.documentType}:${document.documentId}`;
      if (documentKeys.has(documentKey)) {
        throw new Error(
          `Push request contains duplicate Canonical document target ${documentKey}.`
        );
      }
      documentKeys.add(documentKey);
    }

    const committed: PushDocumentsResult<TPayload>['committed'] = [];
    let cursor = 0;
    for (const document of input.documents) {
      const request = {
        datasetId: input.datasetId,
        deviceId: input.deviceId,
        documents: [document],
        unboundScoutProfileIds: input.unboundScoutProfileIds,
      };
      const result = await this.officialSyncProtocol.pushDocuments<TPayload>(request).catch(error => {
        // Rules can reject a stale cursor/change write before Firestore reports
        // contention. Re-read once under the same authority and claim guard so
        // the protocol can identify the winner. A genuine denial still fails.
        if (
          document.documentType !== 'scout-profile' ||
          !input.unboundScoutProfileIds?.includes(document.documentId) ||
          !isPermissionDenied(error)
        ) throw error;
        return this.officialSyncProtocol.pushDocuments<TPayload>(request);
      });
      committed.push(...result.committed);
      cursor = result.cursor;
    }

    return { committed, cursor };
  }

  async submitRejoinRecoveryBatch<TPayload = unknown>(
    input: SubmitRejoinRecoveryBatchInput<TPayload>
  ): Promise<RejoinRecoveryBatch<TPayload>> {
    assertDestructiveItemLimit(
      input.documents.length,
      JOINED_FIRESTORE_DESTRUCTIVE_ITEM_LIMIT,
      'Joined-device Firebase rejoin submissions'
    );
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
    assertDestructiveItemLimit(
      input.decisions.length,
      JOINED_FIRESTORE_DESTRUCTIVE_ITEM_LIMIT,
      'Joined-device Firebase rejoin decisions'
    );
    return this.officialSyncProtocol.reviewRejoinRecoveryBatch(input);
  }

  async reconsiderRejectedRejoinEntries(
    input: ReconsiderRejectedRejoinEntriesInput
  ): Promise<RejoinRecoveryBatch> {
    assertDestructiveItemLimit(
      input.entryIds.length,
      JOINED_FIRESTORE_DESTRUCTIVE_ITEM_LIMIT,
      'Joined-device Firebase rejoin reconsiderations'
    );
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
    assertDestructiveItemLimit(
      input.decisions.length,
      SERVER_LOCAL_FIRESTORE_DESTRUCTIVE_ITEM_LIMIT,
      'Server-local Firebase rejoin decisions'
    );
    return this.officialSyncProtocol.reviewRejoinRecoveryBatchServerLocal(input);
  }

  async reconsiderRejectedRejoinEntriesServerLocal(
    input: ReconsiderRejectedRejoinEntriesServerLocalInput
  ): Promise<RejoinRecoveryBatch> {
    this.requireServerLocalCapability('Server-local rejoin recovery review');
    assertDestructiveItemLimit(
      input.entryIds.length,
      SERVER_LOCAL_FIRESTORE_DESTRUCTIVE_ITEM_LIMIT,
      'Server-local Firebase rejoin reconsiderations'
    );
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
      changesCollection(this.firestore, input.datasetId),
      where('cursor', '>', input.afterCursor),
      where('cursor', '<=', publishedCursor),
      orderBy('cursor', 'asc'),
      limit(pageSize + 1)
    );
    const snapshot = await getDocs(changesQuery);
    const changes = snapshot.docs
      .slice(0, pageSize)
      .map(changeDocument =>
        fromFirestoreCanonicalChange(changeDocument.data() as CanonicalSyncChange<TPayload>)
      );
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
      getCountFromServer(canonicalDocumentsCollection(this.firestore, datasetId)),
      getCountFromServer(devicesCollection(this.firestore, datasetId)),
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
      getCountFromServer(canonicalDocumentsCollection(this.firestore, input.datasetId)),
      getDoc(cursorRef(this.firestore, input.datasetId)),
      getDocs(
        query(
          changesCollection(this.firestore, input.datasetId),
          orderBy('cursor', 'desc'),
          limit(1)
        )
      ),
      getDocs(devicesCollection(this.firestore, input.datasetId)),
      getDocs(publicCleanupDevicesCollection(this.firestore, input.datasetId)),
      getDocs(sharedCleanupEventsCollection(this.firestore, input.datasetId)),
      getDocs(sharedDeviceRevocationEventsCollection(this.firestore, input.datasetId)),
      getDocs(sharedRestoreEventsCollection(this.firestore, input.datasetId)),
    ]);
    const dataset = datasetSnapshot.data() as TeamDataset;
    const cursorMetadata = cursorSnapshot.data() as FirestoreCursorMetadata | undefined;

    return projectJoinedDatasetOverview({
      dataset,
      documentCount: documentCount.data().count,
      currentCursor: cursorMetadata?.currentCursor ?? 0,
      devices: deviceSnapshots.docs.map(snapshot => snapshot.data() as JoinedDeviceIdentity),
      cleanupCapabilities: cleanupCapabilitySnapshots.docs.map(
        snapshot => snapshot.data() as CleanupCapabilityProjection
      ),
      changes: latestChanges.docs.map(snapshot =>
        fromFirestoreCanonicalChange(snapshot.data() as CanonicalSyncChange)
      ),
      sharedCleanupEvents: sharedCleanupEventSnapshots.docs.map(
        snapshot => snapshot.data() as CleanupDatasetEventRecord
      ),
      sharedDeviceRevocationEvents: sharedDeviceRevocationEventSnapshots.docs.map(
        snapshot => snapshot.data() as DeviceRevocationDatasetEventRecord
      ),
      sharedRestoreEvents: sharedRestoreEventSnapshots.docs.map(
        snapshot => snapshot.data() as SharedRestoreEvent
      ),
      checkedAt: Date.now(),
    });
  }
}

function assertDestructiveItemLimit(count: number, maximum: number, label: string): void {
  if (count > maximum) {
    throw new Error(
      `${label} are limited to ${maximum} per operation so Firestore can authorize and commit the write atomically.`
    );
  }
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
