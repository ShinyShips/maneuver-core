import { FirestoreRestoreReviews } from './firestoreRestoreReviews';
import { FirestoreDatasetVersions } from './firestoreDatasetVersions';
import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signOut, type Auth } from 'firebase/auth';
import {
  and,
  or,
  connectFirestoreEmulator,
  getCountFromServer,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  getFirestore,
  initializeFirestore,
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
  CanonicalSyncDocument,
  CleanupAuthorityGrant,
  CleanupCanonicalDocumentsInput,
  CleanupCanonicalDocumentsResult,
  CleanupDeviceClient,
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
  PushDocumentsInput,
  PushDocumentsResult,
  ProvisionCleanupAuthorityInput,
  ScoutRemoteSyncClient,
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
import { FirestoreCanonicalDocumentCommitStore, type PulledHead } from './firestoreCanonicalDocumentCommitStore';
import { FirestoreCleanupProtocolStore } from './firestoreCleanupProtocolStore';
import { FirestoreRejoinRecoveryProtocolStore } from './firestoreRejoinRecoveryProtocolStore';
import { FirestoreTeamDatasetMembershipStore } from './firestoreTeamDatasetMembershipStore';
import type { FirebaseRemoteSyncConfig } from './remoteSyncFirebaseConfig';
import { FirebaseAuthenticatedAccess, isPermissionDenied } from './firebaseAuthenticatedAccess';
import {
  activeVersion,
  canonicalDocumentsCollection,
  changesCollection,
  cursorRef,
  membershipRef,
  datasetEventRef,
  datasetRef,
  deviceRef,
  accessRef,
  accessEpoch,
  deviceAtEpoch,
  devicesCollection,
  fromFirestoreCanonicalChange,
  fromFirestoreCanonicalDocument,
  pitPhotoRef,
  savePitPhoto,
  type FirestoreCanonicalDocumentRecord,
  publicCleanupDevicesCollection,
  sharedCleanupEventRef,
  sharedCleanupEventsCollection,
  sharedDeviceRevocationEventRef,
  sharedDeviceRevocationEventsCollection,
  sharedRestoreEventRef,
  sharedRestoreEventsCollection,
  type FirestoreCursorMetadata,
} from './firestoreDatasetContext';

import { MATCH_UPLOAD_BATCH_SIZE } from '../matchUpload';

const connectedEmulators = new Set<string>();
const connectedAuthEmulators = new Set<string>();
const JOINED_FIRESTORE_DESTRUCTIVE_ITEM_LIMIT = 5;

export function createFirebaseScoutRemoteSyncClient(
  config: FirebaseRemoteSyncConfig
): ScoutRemoteSyncClient {
  return createScoutRemoteSyncClientFacade(new FirebaseRemoteSyncAdapter(config, 'scout'));
}

export function createOwnerMaintenanceClient(config: FirebaseRemoteSyncConfig) {
  const {
    listCleanupRecords,
    cleanupCanonicalDocuments,
    revokeJoinedDevice,
    listRejoinRecoveryBatches,
    previewRejoinRecoveryBatch,
    reviewRejoinRecoveryBatch,
    reconsiderRejectedRejoinEntries,
  } = createCleanupDeviceClientFacade(new FirebaseRemoteSyncAdapter(config, 'operator'));
  return {
    listCleanupRecords,
    cleanupCanonicalDocuments,
    revokeJoinedDevice,
    listRejoinRecoveryBatches,
    previewRejoinRecoveryBatch,
    reviewRejoinRecoveryBatch,
    reconsiderRejectedRejoinEntries,
  };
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

function createScoutRemoteSyncClientFacade(
  implementation: FirebaseRemoteSyncAdapter
): ScoutRemoteSyncClient {
  return {
    joinDataset: input => implementation.joinDataset(input),
    submitRestoreEdit: (datasetId, deviceId, edit) =>
      implementation.reviews.submit(datasetId, deviceId, edit),
    pushDocuments: input => implementation.pushDocuments(input),
    pullChanges: input => implementation.pullChanges(input),
    uploadPitPhoto: photo => implementation.uploadPitPhoto(photo),
    downloadPitPhoto: input => implementation.downloadPitPhoto(input),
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
    reviews: implementation.reviews,
    captureBackup: datasetId => implementation.captureBackup(datasetId),
    listCleanupRecords: datasetId => implementation.listCleanupRecords(datasetId),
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

class FirebaseRemoteSyncAdapter implements ScoutRemoteSyncClient, DatasetOperatorClient {
  private readonly app: FirebaseApp;
  private readonly auth: Auth;
  private readonly firestore: Firestore;
  private readonly authenticatedAccess: FirebaseAuthenticatedAccess;
  private readonly officialSyncProtocol: OfficialSyncProtocol;
  readonly reviews: FirestoreRestoreReviews;
  private readonly pulledVersions = new Map<string, PulledHead>();

  constructor(
    config: FirebaseRemoteSyncConfig,
    clientKind: 'scout' | 'operator'
  ) {
    if (!import.meta.env.DEV && (config.authEmulator || config.firestoreEmulator)) {
      throw new Error('Test databases are only available in development.');
    }
    const appName =
      config.appName ?? `maneuver-remote-sync-${clientKind}-${config.firebase.projectId}`;
    const existingApp = getApps().find(app => app.name === appName);
    this.app = existingApp ?? initializeApp(config.firebase, appName);
    this.auth = getAuth(this.app);
    // WebKit can buffer the local emulator's streaming responses until the channel closes.
    this.firestore =
      config.firestoreEmulator && typeof window !== 'undefined' && !existingApp
        ? initializeFirestore(this.app, { experimentalForceLongPolling: true })
        : getFirestore(this.app);
    this.reviews = new FirestoreRestoreReviews(this.firestore);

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
      new FirestoreCanonicalDocumentCommitStore(this.firestore, this.pulledVersions),
      new FirestoreTeamDatasetMembershipStore(this.firestore),
      new FirestoreCleanupProtocolStore(this.firestore, this.auth),
      new FirestoreRejoinRecoveryProtocolStore(this.firestore, this.auth)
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

  captureBackup(datasetId: string) {
    return new FirestoreDatasetVersions(this.firestore).capture(datasetId);
  }

  async listCleanupRecords(datasetId: string): Promise<CanonicalSyncDocument[]> {
    const cursorSnapshot = await getDocFromServer(cursorRef(this.firestore, datasetId));
    const snapshot = await getDocsFromServer(
      query(
        canonicalDocumentsCollection(this.firestore, datasetId, activeVersion(cursorSnapshot)),
        where('tombstone', '==', false)
      )
    );
    return snapshot.docs.map(doc =>
      fromFirestoreCanonicalDocument(doc.data() as FirestoreCanonicalDocumentRecord<unknown>)
    );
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
    // Anonymous writes already read the device and protected cursor in the transaction.
    // Diagnose revocation on denial instead of reading the device and epoch twice.
    const anonymous = this.auth.currentUser?.isAnonymous;
    if (!anonymous || input.documents.length === 0) {
      await assertJoinedDevice(this.firestore, input.datasetId, input.deviceId);
    }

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
    const blockedByCleanup: PushDocumentsResult<TPayload>['committed'] = [];
    let cursor = 0;
    const size = input.documents.every(d => d.documentType === 'match-scouting-entry')
      ? MATCH_UPLOAD_BATCH_SIZE
      : 1;
    for (let offset = 0; offset < input.documents.length; offset += size) {
      const documents = input.documents.slice(offset, offset + size);
      const document = documents[0]!;
      const request = {
        datasetId: input.datasetId,
        deviceId: input.deviceId,
        documents,
        unboundScoutProfileIds: input.unboundScoutProfileIds,
      };
      const result = await this.officialSyncProtocol
        .pushDocuments<TPayload>(request)
        .catch(async error => {
          if (!isPermissionDenied(error)) throw error;
          if (anonymous) await assertJoinedDevice(this.firestore, input.datasetId, input.deviceId);
          // Rules can reject a stale cursor/change write before Firestore reports
          // contention. Re-read once under the same authority and claim guard so
          // the protocol can identify the winner. A genuine denial still fails.
          if (
            document.documentType !== 'scout-profile' ||
            !input.unboundScoutProfileIds?.includes(document.documentId)
          )
            throw error;
          return this.officialSyncProtocol.pushDocuments<TPayload>(request);
        });
      if (input.documents.length === 1) return result;
      committed.push(...result.committed);
      if (result.blockedByCleanup) blockedByCleanup.push(...result.blockedByCleanup);
      cursor = result.cursor;
    }

    return { committed, cursor, ...(blockedByCleanup.length ? { blockedByCleanup } : {}) };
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

  async pullChanges<TPayload = unknown>(
    input: PullChangesInput
  ): Promise<PullChangesResult<TPayload>> {
    const { datasetId, deviceId } = input;
    const user = this.auth.currentUser;
    if (user?.isAnonymous) {
      // The server enforces revocation and access epoch on every cursor read.
      // Verify the binding separately so an old device cannot reuse a rejoined session.
      const membership = await getDocFromServer(membershipRef(this.firestore, datasetId, user.uid));
      if (membership.data()?.deviceId !== deviceId) {
        await assertJoinedDevice(this.firestore, datasetId, deviceId);
        throw new RemoteSyncDeviceNotJoinedError(datasetId, deviceId);
      }
    } else {
      await assertJoinedDevice(this.firestore, datasetId, deviceId);
    }
    const pageSize = input.pageSize ?? 100;
    const cursorSnapshot = await getDocFromServer(cursorRef(this.firestore, datasetId)).catch(
      async error => {
        if (user?.isAnonymous && isPermissionDenied(error)) {
          await assertJoinedDevice(this.firestore, datasetId, deviceId);
        }
        throw error;
      }
    );
    const publishedCursor = Math.min(
      (cursorSnapshot.data() as FirestoreCursorMetadata | undefined)?.currentCursor ?? 0,
      input.throughCursor ?? Number.POSITIVE_INFINITY
    );
    const scoutDeviceId =
      user?.isAnonymous && input.throughCursor === undefined ? deviceId : undefined;
    if (publishedCursor <= input.afterCursor) {
      this.pulledVersions.set(datasetId, {
        version: activeVersion(cursorSnapshot),
        cursor: publishedCursor,
        scoutDeviceId: publishedCursor === input.afterCursor ? scoutDeviceId : undefined,
      });
      return {
        changes: [],
        nextCursor: input.afterCursor,
        hasMore: false,
      };
    }
    const source = changesCollection(this.firestore, datasetId, activeVersion(cursorSnapshot));
    const range = and(
      where('cursor', '>', input.afterCursor),
      where('cursor', '<=', publishedCursor)
    );
    // Firestore allows 30 alternatives in a query. Scout profiles use one, leaving 29 events.
    const keys = input.eventKeys;
    let scoped = !!keys?.length && keys.length <= 29;
    const fetchPage = () =>
      getDocsFromServer(
        query(
          source,
          scoped
            ? and(
                range,
                or(
                  where('document.scopeKey', 'in', keys),
                  where('documentType', '==', 'scout-profile')
                )
              )
            : range,
          orderBy('cursor', 'asc'),
          limit(pageSize + 1)
        )
      );
    const snapshot = await fetchPage().catch(error => {
      // Self-hosted projects may still be building the composite indexes.
      if (!scoped || error.code !== 'failed-precondition' || !/index/i.test(error.message))
        throw error;
      scoped = false;
      return fetchPage();
    });
    const changes = snapshot.docs
      .slice(0, pageSize)
      .map(changeDocument =>
        fromFirestoreCanonicalChange(changeDocument.data() as CanonicalSyncChange<TPayload>)
      );
    const lastChange = changes.at(-1);
    const hasMore = snapshot.docs.length > pageSize;
    const scannedThrough = scoped && !hasMore ? publishedCursor : undefined;
    this.pulledVersions.set(datasetId, {
      version: activeVersion(cursorSnapshot),
      cursor: scannedThrough ?? lastChange?.cursor ?? input.afterCursor,
      scoutDeviceId:
        !hasMore && (scannedThrough ?? lastChange?.cursor) === publishedCursor
          ? scoutDeviceId
          : undefined,
    });

    return {
      changes,
      nextCursor: lastChange?.cursor ?? input.afterCursor,
      hasMore,
      scannedThrough,
    };
  }

  async uploadPitPhoto({ datasetId, deviceId, photoId, ...photo }: PitPhoto): Promise<void> {
    await this.withPhotoAccess(datasetId, deviceId, async () => {
      await savePitPhoto(this.firestore, datasetId, { photoId, ...photo }, deviceId);
    });
  }

  async downloadPitPhoto({
    datasetId,
    deviceId,
    photoId,
  }: PitPhotoRequest): Promise<string | undefined> {
    return this.withPhotoAccess(datasetId, deviceId, async () => {
      const snapshot = await getDocFromServer(pitPhotoRef(this.firestore, datasetId, photoId));
      const data: unknown = snapshot.data()?.data;
      return typeof data === 'string' ? data : undefined;
    });
  }

  private async withPhotoAccess<T>(
    datasetId: string,
    deviceId: string,
    work: () => Promise<T>
  ): Promise<T> {
    try {
      return await work();
    } catch (error) {
      // Say so if this device was disconnected, instead of only that access was denied.
      if (isPermissionDenied(error)) await assertJoinedDevice(this.firestore, datasetId, deviceId);
      throw error;
    }
  }

  async getDatasetHealth(datasetId: string): Promise<DatasetHealth> {
    await assertDatasetExists(this.firestore, datasetId);

    const cursorSnapshot = await getDocFromServer(cursorRef(this.firestore, datasetId));
    const [documentCount, devices, marker] = await Promise.all([
      getCountFromServer(
        query(
          canonicalDocumentsCollection(this.firestore, datasetId, activeVersion(cursorSnapshot)),
          where('tombstone', '==', false)
        )
      ),
      getDocsFromServer(devicesCollection(this.firestore, datasetId)),
      getDocFromServer(accessRef(this.firestore, datasetId)),
    ]);
    const cursorMetadata = cursorSnapshot.data() as FirestoreCursorMetadata | undefined;

    return {
      datasetId,
      documentCount: documentCount.data().count,
      deviceCount: devices.docs.filter(
        row => deviceAtEpoch(row, accessEpoch(marker)).revokedAt === undefined
      ).length,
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

    const cursorSnapshot = await getDocFromServer(cursorRef(this.firestore, input.datasetId));
    const [
      datasetSnapshot,
      documentCount,
      latestChanges,
      deviceSnapshots,
      accessSnapshot,
      cleanupCapabilitySnapshots,
      sharedCleanupEventSnapshots,
      sharedDeviceRevocationEventSnapshots,
      sharedRestoreEventSnapshots,
    ] = await Promise.all([
      getDoc(datasetRef(this.firestore, input.datasetId)),
      getCountFromServer(
        query(
          canonicalDocumentsCollection(this.firestore, input.datasetId, activeVersion(cursorSnapshot)),
          where('tombstone', '==', false)
        )
      ),
      getDocs(
        query(
          changesCollection(this.firestore, input.datasetId, activeVersion(cursorSnapshot)),
          orderBy('cursor', 'desc'),
          limit(1)
        )
      ),
      getDocs(devicesCollection(this.firestore, input.datasetId)),
      getDoc(accessRef(this.firestore, input.datasetId)),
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
      devices: deviceSnapshots.docs.map(snapshot =>
        deviceAtEpoch(snapshot, accessEpoch(accessSnapshot))
      ),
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
  const [snapshot, marker] = await Promise.all([
    getDoc(deviceRef(firestore, datasetId, deviceId)),
    getDoc(accessRef(firestore, datasetId)),
  ]);

  return assertJoinedDeviceSnapshot(snapshot, datasetId, deviceId, accessEpoch(marker));
}

function assertJoinedDeviceSnapshot(
  snapshot: DocumentSnapshot,
  datasetId: string,
  deviceId: string,
  epoch: number
): JoinedDeviceIdentity {
  if (!snapshot.exists()) {
    throw new RemoteSyncDeviceNotJoinedError(datasetId, deviceId);
  }

  const identity = deviceAtEpoch(snapshot, epoch);

  if (identity.revokedAt !== undefined) {
    throw new RemoteSyncDeviceRevokedError(datasetId, deviceId);
  }

  return identity;
}
