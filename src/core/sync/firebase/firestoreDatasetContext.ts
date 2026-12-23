import {
  collection,
  doc,
  type DocumentSnapshot,
  type Firestore,
  type Timestamp,
  type Transaction,
} from 'firebase/firestore';
import type { DatasetMutationLock } from '../officialSyncProtocol';
import type { CleanupCapabilityProjection } from '../datasetOverview';
import type {
  CanonicalSyncChange,
  CanonicalSyncDocument,
  JoinedDeviceIdentity,
  RejoinRecoveryBatch,
  RejoinRecoveryEntry,
  TeamDataset,
} from '../types';

export const firestoreDatasetCollections = {
  datasets: 'datasets',
  documents: 'documents',
  changes: 'document_changes',
  devices: 'devices',
  credentials: 'credentials',
  cleanupCredentials: 'cleanup_credentials',
  memberships: 'memberships',
  operators: 'operators',
  joinProofs: 'join_proofs',
  cleanupProofs: 'cleanup_proofs',
  cleanupAuthorityClaims: 'cleanup_authority_claims',
  publicCleanupDevices: 'public_cleanup_devices',
  datasetEvents: 'dataset_events',
  sharedRestoreEvents: 'shared_restore_events',
  sharedCleanupEvents: 'shared_cleanup_events',
  sharedDeviceRevocationEvents: 'shared_device_revocation_events',
  rejoinRecoveryBatches: 'rejoin_recovery_batches',
  rejoinRecoveryEntries: 'entries',
  metadata: 'metadata',
} as const;

export const firestoreDatasetMetadataIds = {
  cursor: 'cursor',
  mutationLock: 'mutation_lock',
} as const;

export interface FirestoreCursorMetadata {
  currentCursor?: number;
  activeVersion?: string;
}

export interface FirestoreDatasetOperatorRecord {
  datasetId: string;
  uid: string;
  role: 'owner';
  createdAt: number;
}

export interface FirestoreTeamDatasetRecord {
  importPending?: true;
  importKey?: string;
  datasetId: string;
  displayName: string;
  teamNumber?: number;
  season?: number;
  createdAt: number;
  createdByDeviceId: string;
  ownerUid: string;
}

/**
 * Provider-local publication metadata. The cursor makes a Canonical document
 * write independently auditable by Firestore Rules: a joined browser cannot
 * change the current-state projection without publishing the matching
 * append-only change and cursor in the same atomic write.
 */
export interface FirestoreCanonicalDocumentRecord<
  TPayload = unknown,
> extends CanonicalSyncDocument<TPayload> {
  lastChangeCursor: number;
}

export interface FirestoreCanonicalChangeRecord<TPayload = unknown> extends Omit<
  CanonicalSyncChange<TPayload>,
  'document'
> {
  document: FirestoreCanonicalDocumentRecord<TPayload>;
}

export function accessRef(firestore: Firestore, datasetId: string) {
  return doc(datasetRef(firestore, datasetId), 'metadata', 'access');
}

export function accessEpoch(snapshot: DocumentSnapshot): number {
  return snapshot.get('epoch') ?? 0;
}

export function deviceAtEpoch(
  snapshot: DocumentSnapshot,
  epoch: number
): FirestoreJoinedDeviceRecord {
  const device = snapshot.data() as FirestoreJoinedDeviceRecord;
  return (device.accessEpoch ?? 0) === epoch || device.revokedAt !== undefined
    ? device
    : { ...device, revokedAt: epoch };
}

export interface FirestoreJoinedDeviceRecord {
  accessEpoch?: number;
  datasetId: string;
  deviceId: string;
  displayName: string;
  joinedAt: number;
  authUid: string;
  revokedAt?: number;
  /** Provider-local reverse link used by Firestore Rules to require revocation audit publication. */
  revocationEventId?: string;
}

export interface FirestoreRejoinRecoveryBatchManifestRecord<TPayload = unknown> extends Omit<
  RejoinRecoveryBatch<TPayload>,
  'entries' | 'status'
> {
  entryIds: string[];
}

export interface FirestoreRejoinRecoveryEntryRecord<
  TPayload = unknown,
> extends RejoinRecoveryEntry<TPayload> {
  datasetId: string;
  batchId: string;
  revokedDeviceId: string;
  submittedByDeviceId: string;
  submittedAt: number;
}

export interface FirestoreDatasetMembershipRecord {
  datasetId: string;
  uid: string;
  deviceId: string;
  joinedAt: number;
}

export interface FirestorePrivateCredentialRecord {
  accessEpoch?: number;
  datasetId: string;
  credentialId: string;
  credentialKind: 'join' | 'cleanup';
  secretHash: string;
  createdAt: number;
  createdByUid: string;
  expiresAt?: number;
  revokedAt?: number;
}

export interface FirestoreTransientCredentialProof {
  datasetId: string;
  uid: string;
  deviceId: string;
  credentialId: string;
  credentialSecret: string;
  createdAt: number;
  expiresAt: Timestamp;
}

export interface FirestoreDatasetMutationLockRecord {
  kind: DatasetMutationLock;
  operationId: string;
  acquiredAt: number;
  leaseExpiresAt?: number;
  status: 'active' | 'failed';
  failedAt?: number;
}

export interface FirestoreJoinedCleanupAuthorizationSnapshot {
  authorizationDevice?: JoinedDeviceIdentity;
  authorizationCapability?: CleanupCapabilityProjection;
}

export async function readDatasetMutationSnapshot(
  transaction: Transaction,
  firestore: Firestore,
  datasetId: string
): Promise<DocumentSnapshot> {
  return transaction.get(operationLockRef(firestore, datasetId));
}

export function projectActiveDatasetMutation(
  snapshot: DocumentSnapshot
): DatasetMutationLock | undefined {
  if (!snapshot.exists()) return undefined;

  const kind = snapshot.data()?.kind;
  if (kind !== 'restore' && kind !== 'membership-reset') {
    throw new Error('Remote sync dataset has an invalid mutation lock.');
  }

  return kind;
}

export async function readActiveDatasetMutation(
  transaction: Transaction,
  firestore: Firestore,
  datasetId: string
): Promise<DatasetMutationLock | undefined> {
  return projectActiveDatasetMutation(
    await readDatasetMutationSnapshot(transaction, firestore, datasetId)
  );
}

export function readCurrentCursor(snapshot: DocumentSnapshot): number {
  return (snapshot.data() as FirestoreCursorMetadata | undefined)?.currentCursor ?? 0;
}

export function requireDatasetSnapshot(snapshot: DocumentSnapshot, datasetId: string): TeamDataset {
  if (!snapshot.exists()) {
    throw new Error(`Remote sync dataset not found: ${datasetId}`);
  }

  return snapshot.data() as TeamDataset;
}

export function toFirestoreCanonicalDocument<TPayload>(
  document: CanonicalSyncDocument<TPayload>,
  lastChangeCursor: number
): FirestoreCanonicalDocumentRecord<TPayload> {
  return {
    ...document,
    lastChangeCursor,
  };
}

export function fromFirestoreCanonicalDocument<TPayload>(
  record: CanonicalSyncDocument<TPayload> | FirestoreCanonicalDocumentRecord<TPayload>
): CanonicalSyncDocument<TPayload> {
  const document = {
    ...record,
  } as Partial<FirestoreCanonicalDocumentRecord<TPayload>>;
  delete document.lastChangeCursor;
  return document as CanonicalSyncDocument<TPayload>;
}

export function toFirestoreCanonicalChange<TPayload>(
  change: CanonicalSyncChange<TPayload>
): FirestoreCanonicalChangeRecord<TPayload> {
  return {
    ...change,
    document: toFirestoreCanonicalDocument(change.document, change.cursor),
  };
}

export function fromFirestoreCanonicalChange<TPayload>(
  record: CanonicalSyncChange<TPayload> | FirestoreCanonicalChangeRecord<TPayload>
): CanonicalSyncChange<TPayload> {
  return {
    ...record,
    document: fromFirestoreCanonicalDocument(record.document),
  };
}

export function toPortableTeamDataset(record: FirestoreTeamDatasetRecord): TeamDataset {
  const dataset = { ...record } as Partial<FirestoreTeamDatasetRecord>;
  delete dataset.ownerUid;
  delete dataset.importPending;
  delete dataset.importKey;
  return dataset as TeamDataset;
}

// The owner has an audit identity but never needs a scout membership.
export const ownerActorId = 'team-owner';

export function ownerAuthorization(
  snapshot: DocumentSnapshot,
  uid?: string,
  actorId?: string
): FirestoreJoinedCleanupAuthorizationSnapshot | undefined {
  if (actorId !== ownerActorId || !uid || snapshot.data()?.ownerUid !== uid) return undefined;
  return {
    authorizationDevice: {
      datasetId: snapshot.id,
      deviceId: ownerActorId,
      displayName: 'Team owner',
      joinedAt: 0,
    },
    authorizationCapability: { deviceId: ownerActorId },
  };
}

export async function readJoinedCleanupAuthorization(
  transaction: Transaction,
  firestore: Firestore,
  datasetId: string,
  deviceId: string | undefined
): Promise<FirestoreJoinedCleanupAuthorizationSnapshot> {
  if (deviceId === undefined) return {};
  const [deviceSnapshot, capabilitySnapshot] = await Promise.all([
    transaction.get(deviceRef(firestore, datasetId, deviceId)),
    transaction.get(publicCleanupDeviceRef(firestore, datasetId, deviceId)),
  ]);

  return projectJoinedCleanupAuthorization(deviceSnapshot, capabilitySnapshot);
}

export function projectJoinedCleanupAuthorization(
  deviceSnapshot: DocumentSnapshot | undefined,
  capabilitySnapshot: DocumentSnapshot | undefined
): FirestoreJoinedCleanupAuthorizationSnapshot {
  return {
    ...(deviceSnapshot?.exists()
      ? { authorizationDevice: deviceSnapshot.data() as JoinedDeviceIdentity }
      : {}),
    ...(capabilitySnapshot?.exists()
      ? {
          authorizationCapability: capabilitySnapshot.data() as CleanupCapabilityProjection,
        }
      : {}),
  };
}

export interface FirestoreCleanupAuthorityClaimRecord {
  datasetId: string;
  uid: string;
  deviceId: string;
  credentialId: string;
  provisionedAt: number;
  expiresAt?: number;
}

export function datasetRef(firestore: Firestore, datasetId: string) {
  return doc(firestore, firestoreDatasetCollections.datasets, datasetId);
}

export function datasetCollection(firestore: Firestore) {
  return collection(firestore, firestoreDatasetCollections.datasets);
}

export function datasetSubcollection(
  firestore: Firestore,
  datasetId: string,
  collectionName: string
) {
  return collection(datasetRef(firestore, datasetId), collectionName);
}

export function cursorRef(firestore: Firestore, datasetId: string) {
  return doc(
    datasetRef(firestore, datasetId),
    firestoreDatasetCollections.metadata,
    firestoreDatasetMetadataIds.cursor
  );
}

export function operationLockRef(firestore: Firestore, datasetId: string) {
  return doc(
    datasetRef(firestore, datasetId),
    firestoreDatasetCollections.metadata,
    firestoreDatasetMetadataIds.mutationLock
  );
}

export function activeVersion(snapshot: DocumentSnapshot): string | null {
  return snapshot.data()?.activeVersion ?? null;
}

export function cursorRecord(currentCursor: number, version: string | null) {
  return version === null ? { currentCursor } : { currentCursor, activeVersion: version };
}

export function versionRoot(firestore: Firestore, datasetId: string, version: string | null) {
  const dataset = datasetRef(firestore, datasetId);
  return version === null ? dataset : doc(dataset, 'versions', version);
}

export function canonicalDocumentRef(
  firestore: Firestore,
  datasetId: string,
  documentType: string,
  documentId: string,
  version: string | null
) {
  return doc(
    canonicalDocumentsCollection(firestore, datasetId, version),
    documentType + '_' + documentId
  );
}

export function canonicalDocumentsCollection(
  firestore: Firestore,
  datasetId: string,
  version: string | null
) {
  return collection(
    versionRoot(firestore, datasetId, version),
    firestoreDatasetCollections.documents
  );
}

export function changeRef(
  firestore: Firestore,
  datasetId: string,
  cursor: number,
  version: string | null
) {
  return doc(changesCollection(firestore, datasetId, version), cursor.toString());
}

export function changesCollection(firestore: Firestore, datasetId: string, version: string | null) {
  return collection(
    versionRoot(firestore, datasetId, version),
    firestoreDatasetCollections.changes
  );
}

export function deviceRef(firestore: Firestore, datasetId: string, deviceId: string) {
  return doc(datasetRef(firestore, datasetId), firestoreDatasetCollections.devices, deviceId);
}

export function devicesCollection(firestore: Firestore, datasetId: string) {
  return datasetSubcollection(firestore, datasetId, firestoreDatasetCollections.devices);
}

export function ownerInviteRef(firestore: Firestore, datasetId: string) {
  return doc(datasetRef(firestore, datasetId), 'owner_invites', 'current');
}

export function credentialRef(firestore: Firestore, datasetId: string, credentialId: string) {
  return doc(
    datasetRef(firestore, datasetId),
    firestoreDatasetCollections.credentials,
    credentialId
  );
}

export function credentialsCollection(firestore: Firestore, datasetId: string) {
  return datasetSubcollection(firestore, datasetId, firestoreDatasetCollections.credentials);
}

export function cleanupCredentialRef(
  firestore: Firestore,
  datasetId: string,
  credentialId: string
) {
  return doc(
    datasetRef(firestore, datasetId),
    firestoreDatasetCollections.cleanupCredentials,
    credentialId
  );
}

export function membershipRef(firestore: Firestore, datasetId: string, uid: string) {
  return doc(datasetRef(firestore, datasetId), firestoreDatasetCollections.memberships, uid);
}

export function operatorRef(firestore: Firestore, datasetId: string, uid: string) {
  return doc(datasetRef(firestore, datasetId), firestoreDatasetCollections.operators, uid);
}

export function joinProofRef(firestore: Firestore, datasetId: string, uid: string) {
  return doc(datasetRef(firestore, datasetId), firestoreDatasetCollections.joinProofs, uid);
}

export function cleanupProofRef(firestore: Firestore, datasetId: string, uid: string) {
  return doc(datasetRef(firestore, datasetId), firestoreDatasetCollections.cleanupProofs, uid);
}

export function cleanupAuthorityClaimRef(
  firestore: Firestore,
  datasetId: string,
  deviceId: string
) {
  return doc(
    datasetRef(firestore, datasetId),
    firestoreDatasetCollections.cleanupAuthorityClaims,
    deviceId
  );
}

export function publicCleanupDeviceRef(firestore: Firestore, datasetId: string, deviceId: string) {
  return doc(
    datasetRef(firestore, datasetId),
    firestoreDatasetCollections.publicCleanupDevices,
    deviceId
  );
}

export function publicCleanupDevicesCollection(firestore: Firestore, datasetId: string) {
  return datasetSubcollection(
    firestore,
    datasetId,
    firestoreDatasetCollections.publicCleanupDevices
  );
}

export function datasetEventRef(firestore: Firestore, datasetId: string, eventId: string) {
  return doc(datasetRef(firestore, datasetId), firestoreDatasetCollections.datasetEvents, eventId);
}

export function sharedRestoreEventRef(firestore: Firestore, datasetId: string, eventId: string) {
  return doc(
    datasetRef(firestore, datasetId),
    firestoreDatasetCollections.sharedRestoreEvents,
    eventId
  );
}

export function sharedRestoreEventsCollection(firestore: Firestore, datasetId: string) {
  return datasetSubcollection(
    firestore,
    datasetId,
    firestoreDatasetCollections.sharedRestoreEvents
  );
}

export function sharedCleanupEventRef(firestore: Firestore, datasetId: string, eventId: string) {
  return doc(
    datasetRef(firestore, datasetId),
    firestoreDatasetCollections.sharedCleanupEvents,
    eventId
  );
}

export function sharedCleanupEventsCollection(firestore: Firestore, datasetId: string) {
  return datasetSubcollection(
    firestore,
    datasetId,
    firestoreDatasetCollections.sharedCleanupEvents
  );
}

export function sharedDeviceRevocationEventRef(
  firestore: Firestore,
  datasetId: string,
  eventId: string
) {
  return doc(
    datasetRef(firestore, datasetId),
    firestoreDatasetCollections.sharedDeviceRevocationEvents,
    eventId
  );
}

export function sharedDeviceRevocationEventsCollection(firestore: Firestore, datasetId: string) {
  return datasetSubcollection(
    firestore,
    datasetId,
    firestoreDatasetCollections.sharedDeviceRevocationEvents
  );
}

export function rejoinRecoveryBatchRef(firestore: Firestore, datasetId: string, batchId: string) {
  return doc(
    datasetRef(firestore, datasetId),
    firestoreDatasetCollections.rejoinRecoveryBatches,
    batchId
  );
}

export function rejoinRecoveryBatchesCollection(firestore: Firestore, datasetId: string) {
  return datasetSubcollection(
    firestore,
    datasetId,
    firestoreDatasetCollections.rejoinRecoveryBatches
  );
}

export function rejoinRecoveryEntryRef(
  firestore: Firestore,
  datasetId: string,
  batchId: string,
  entryId: string
) {
  return doc(
    rejoinRecoveryBatchRef(firestore, datasetId, batchId),
    firestoreDatasetCollections.rejoinRecoveryEntries,
    entryId
  );
}

export function rejoinRecoveryEntriesCollection(
  firestore: Firestore,
  datasetId: string,
  batchId: string
) {
  return collection(
    rejoinRecoveryBatchRef(firestore, datasetId, batchId),
    firestoreDatasetCollections.rejoinRecoveryEntries
  );
}
