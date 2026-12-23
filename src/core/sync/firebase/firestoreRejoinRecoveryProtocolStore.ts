import type { Auth } from 'firebase/auth';
import {
  getDoc,
  getDocs,
  runTransaction,
  type Firestore,
  type Transaction,
} from 'firebase/firestore';
import type {
  RejoinRecoveryAuthorizer,
  RejoinRecoveryAuthorizationSnapshot,
  RejoinRecoveryBatchRequest,
  RejoinRecoveryBatchSnapshot,
  RejoinRecoveryBatchesSnapshot,
  RejoinRecoveryProtocolMutation,
  RejoinRecoveryProtocolStore,
  RejoinRecoverySubmissionRequest,
  RejoinRecoverySubmissionSnapshot,
  RejoinRecoverySubmittedBatchRequest,
  RejoinRecoverySubmittedBatchSnapshot,
} from '../rejoinRecoveryProtocol';
import type {
  CanonicalSyncDocument,
  JoinedDeviceIdentity,
  RejoinRecoveryBatch,
  RejoinRecoveryEntry,
} from '../types';
import {
  canonicalDocumentRef,
  changeRef,
  activeVersion,
  cursorRecord,
  cursorRef,
  datasetRef,
  deviceRef,
  accessEpoch,
  accessRef,
  deviceAtEpoch,
  fromFirestoreCanonicalDocument,
  projectJoinedCleanupAuthorization,
  publicCleanupDeviceRef,
  readActiveDatasetMutation,
  readCurrentCursor,
  ownerAuthorization,
  readJoinedCleanupAuthorization,
  rejoinRecoveryBatchRef,
  rejoinRecoveryBatchesCollection,
  rejoinRecoveryEntriesCollection,
  rejoinRecoveryEntryRef,
  requireDatasetSnapshot,
  toFirestoreCanonicalChange,
  toFirestoreCanonicalDocument,
  type FirestoreRejoinRecoveryBatchManifestRecord,
  type FirestoreRejoinRecoveryEntryRecord,
} from './firestoreDatasetContext';

const FIRESTORE_REJOIN_RECOVERY_ENTRY_LIMIT = 5;

export class FirestoreRejoinRecoveryProtocolStore implements RejoinRecoveryProtocolStore {
  constructor(
    private readonly firestore: Firestore,
    private readonly auth?: Auth
  ) {}

  async withSubmissionTransaction<TResult>(
    request: RejoinRecoverySubmissionRequest,
    decide: (snapshot: RejoinRecoverySubmissionSnapshot) => RejoinRecoveryProtocolMutation<TResult>
  ): Promise<TResult> {
    return runTransaction(this.firestore, async transaction => {
      const activeDatasetMutation = await readActiveDatasetMutation(
        transaction,
        this.firestore,
        request.datasetId
      );
      const submittingDeviceSnapshot = await transaction.get(
        deviceRef(this.firestore, request.datasetId, request.submittingDeviceId)
      );
      const revokedDeviceSnapshot = await transaction.get(
        deviceRef(this.firestore, request.datasetId, request.revokedDeviceId)
      );
      const epoch = accessEpoch(
        await transaction.get(accessRef(this.firestore, request.datasetId))
      );
      let existingBatch: RejoinRecoveryBatch | undefined;
      if (request.batchId !== undefined) {
        const existing = await transaction.get(
          rejoinRecoveryBatchRef(this.firestore, request.datasetId, request.batchId)
        );
        if (existing.exists()) {
          const manifest = existing.data() as FirestoreRejoinRecoveryBatchManifestRecord;
          const records: FirestoreRejoinRecoveryEntryRecord[] = [];
          for (const entryId of manifest.entryIds) {
            const entry = await transaction.get(
              rejoinRecoveryEntryRef(this.firestore, request.datasetId, request.batchId, entryId)
            );
            if (entry.exists()) records.push(entry.data() as FirestoreRejoinRecoveryEntryRecord);
          }
          existingBatch = hydrateRejoinRecoveryBatch(manifest, records);
        }
      }
      const mutation = decide({
        ...(existingBatch === undefined ? {} : { existingBatch }),
        ...(activeDatasetMutation === undefined ? {} : { activeDatasetMutation }),
        ...(submittingDeviceSnapshot.exists()
          ? { submittingDevice: submittingDeviceSnapshot.data() as JoinedDeviceIdentity }
          : {}),
        ...(revokedDeviceSnapshot.exists()
          ? { revokedDevice: deviceAtEpoch(revokedDeviceSnapshot, epoch) }
          : {}),
      });
      const cursorSnapshot = await transaction.get(cursorRef(this.firestore, request.datasetId));
      applyMutation(
        transaction,
        this.firestore,
        request.datasetId,
        mutation,
        activeVersion(cursorSnapshot)
      );
      return mutation.result;
    });
  }

  async readBatches(
    datasetId: string,
    authorizationDeviceId: string | undefined,
    authorize: RejoinRecoveryAuthorizer
  ): Promise<RejoinRecoveryBatchesSnapshot> {
    const [datasetSnapshot, authorizationDeviceSnapshot, authorizationCapabilitySnapshot] =
      await Promise.all([
        getDoc(datasetRef(this.firestore, datasetId)),
        authorizationDeviceId === undefined
          ? Promise.resolve(undefined)
          : getDoc(deviceRef(this.firestore, datasetId, authorizationDeviceId)),
        authorizationDeviceId === undefined
          ? Promise.resolve(undefined)
          : getDoc(publicCleanupDeviceRef(this.firestore, datasetId, authorizationDeviceId)),
      ]);
    requireDatasetSnapshot(datasetSnapshot, datasetId);
    const authorization =
      ownerAuthorization(datasetSnapshot, this.auth?.currentUser?.uid, authorizationDeviceId) ??
      projectJoinedCleanupAuthorization(
        authorizationDeviceSnapshot,
        authorizationCapabilitySnapshot
      );
    authorize(authorization);
    const manifests = await getDocs(rejoinRecoveryBatchesCollection(this.firestore, datasetId));
    const batches = await Promise.all(
      manifests.docs.map(snapshot =>
        readRejoinRecoveryBatch(
          this.firestore,
          datasetId,
          snapshot.data() as FirestoreRejoinRecoveryBatchManifestRecord
        )
      )
    );
    return {
      ...authorization,
      batches,
    };
  }

  async readBatch<TPayload = unknown>(
    request: RejoinRecoveryBatchRequest,
    authorize: RejoinRecoveryAuthorizer
  ): Promise<RejoinRecoveryBatchSnapshot<TPayload>> {
    const [datasetSnapshot, authorizationDeviceSnapshot, authorizationCapabilitySnapshot] =
      await Promise.all([
        getDoc(datasetRef(this.firestore, request.datasetId)),
        request.authorizationDeviceId === undefined
          ? Promise.resolve(undefined)
          : getDoc(deviceRef(this.firestore, request.datasetId, request.authorizationDeviceId)),
        request.authorizationDeviceId === undefined
          ? Promise.resolve(undefined)
          : getDoc(
              publicCleanupDeviceRef(
                this.firestore,
                request.datasetId,
                request.authorizationDeviceId
              )
            ),
      ]);
    requireDatasetSnapshot(datasetSnapshot, request.datasetId);
    const authorization =
      ownerAuthorization(
        datasetSnapshot,
        this.auth?.currentUser?.uid,
        request.authorizationDeviceId
      ) ??
      projectJoinedCleanupAuthorization(
        authorizationDeviceSnapshot,
        authorizationCapabilitySnapshot
      );
    authorize(authorization);
    const batchSnapshot = await getDoc(
      rejoinRecoveryBatchRef(this.firestore, request.datasetId, request.batchId)
    );
    const manifest = batchSnapshot.data() as
      | FirestoreRejoinRecoveryBatchManifestRecord<TPayload>
      | undefined;
    const batch = manifest
      ? await readRejoinRecoveryBatch<TPayload>(this.firestore, request.datasetId, manifest)
      : undefined;
    const cursorSnapshot = await getDoc(cursorRef(this.firestore, request.datasetId));
    const version = activeVersion(cursorSnapshot);
    const existingSnapshots = await Promise.all([
      ...(batch?.entries.map(entry =>
        getDoc(
          canonicalDocumentRef(
            this.firestore,
            request.datasetId,
            entry.document.documentType,
            entry.document.documentId,
            version
          )
        )
      ) ?? []),
    ]);
    return {
      ...authorization,
      ...(batch === undefined ? {} : { batch }),
      existingDocuments: existingSnapshots.map(snapshot =>
        snapshot.exists()
          ? fromFirestoreCanonicalDocument(snapshot.data() as CanonicalSyncDocument<TPayload>)
          : undefined
      ),
      currentCursor: readCurrentCursor(cursorSnapshot),
    };
  }

  async readSubmittedBatch<TPayload = unknown>(
    request: RejoinRecoverySubmittedBatchRequest
  ): Promise<RejoinRecoverySubmittedBatchSnapshot<TPayload>> {
    const [datasetSnapshot, submittingDeviceSnapshot, batchSnapshot] = await Promise.all([
      getDoc(datasetRef(this.firestore, request.datasetId)),
      getDoc(deviceRef(this.firestore, request.datasetId, request.submittingDeviceId)),
      getDoc(rejoinRecoveryBatchRef(this.firestore, request.datasetId, request.batchId)),
    ]);
    requireDatasetSnapshot(datasetSnapshot, request.datasetId);
    const manifest = batchSnapshot.data() as
      | FirestoreRejoinRecoveryBatchManifestRecord<TPayload>
      | undefined;
    const batch = manifest
      ? await readRejoinRecoveryBatch<TPayload>(this.firestore, request.datasetId, manifest)
      : undefined;
    return {
      ...(submittingDeviceSnapshot.exists()
        ? { submittingDevice: submittingDeviceSnapshot.data() as JoinedDeviceIdentity }
        : {}),
      ...(batch === undefined ? {} : { batch }),
    };
  }

  async withBatchTransaction<TResult>(
    request: RejoinRecoveryBatchRequest,
    authorize: RejoinRecoveryAuthorizer,
    decide: (snapshot: RejoinRecoveryBatchSnapshot) => RejoinRecoveryProtocolMutation<TResult>
  ): Promise<TResult> {
    return runTransaction(this.firestore, async transaction => {
      const datasetSnapshot = await transaction.get(datasetRef(this.firestore, request.datasetId));
      const activeDatasetMutation = await readActiveDatasetMutation(
        transaction,
        this.firestore,
        request.datasetId
      );
      requireDatasetSnapshot(datasetSnapshot, request.datasetId);
      const joinedAuthorization =
        ownerAuthorization(
          datasetSnapshot,
          this.auth?.currentUser?.uid,
          request.authorizationDeviceId
        ) ??
        (await readJoinedCleanupAuthorization(
          transaction,
          this.firestore,
          request.datasetId,
          request.authorizationDeviceId
        ));
      const authorization: RejoinRecoveryAuthorizationSnapshot = {
        ...(activeDatasetMutation === undefined ? {} : { activeDatasetMutation }),
        ...joinedAuthorization,
      };
      authorize(authorization);
      const batchSnapshot = await transaction.get(
        rejoinRecoveryBatchRef(this.firestore, request.datasetId, request.batchId)
      );
      const manifest = batchSnapshot.data() as
        | FirestoreRejoinRecoveryBatchManifestRecord
        | undefined;
      const entryRecords: FirestoreRejoinRecoveryEntryRecord[] = [];
      for (const entryId of manifest?.entryIds ?? []) {
        const entrySnapshot = await transaction.get(
          rejoinRecoveryEntryRef(this.firestore, request.datasetId, request.batchId, entryId)
        );
        if (entrySnapshot.exists()) {
          entryRecords.push(entrySnapshot.data() as FirestoreRejoinRecoveryEntryRecord);
        }
      }
      const batch = manifest ? hydrateRejoinRecoveryBatch(manifest, entryRecords) : undefined;
      const canonicalReadEntryIds = new Set(
        request.canonicalReadEntryIds ?? batch?.entries.map(entry => entry.entryId) ?? []
      );
      const cursorSnapshot = await transaction.get(cursorRef(this.firestore, request.datasetId));
      const version = activeVersion(cursorSnapshot);
      const existingDocumentsByEntryId = new Map<string, CanonicalSyncDocument | undefined>();
      for (const entry of batch?.entries ?? []) {
        if (!canonicalReadEntryIds.has(entry.entryId)) continue;
        const snapshot = await transaction.get(
          canonicalDocumentRef(
            this.firestore,
            request.datasetId,
            entry.document.documentType,
            entry.document.documentId,
            version
          )
        );
        existingDocumentsByEntryId.set(
          entry.entryId,
          snapshot.exists()
            ? fromFirestoreCanonicalDocument(snapshot.data() as CanonicalSyncDocument)
            : undefined
        );
      }
      const mutation = decide({
        ...authorization,
        ...(batch === undefined ? {} : { batch }),
        existingDocuments:
          batch?.entries.map(entry => existingDocumentsByEntryId.get(entry.entryId)) ?? [],
        currentCursor: readCurrentCursor(cursorSnapshot),
      });
      applyMutation(transaction, this.firestore, request.datasetId, mutation, version, batch);
      return mutation.result;
    });
  }
}

function applyMutation<TResult>(
  transaction: Transaction,
  firestore: Firestore,
  datasetId: string,
  mutation: RejoinRecoveryProtocolMutation<TResult>,
  version: string | null,
  previousBatch?: RejoinRecoveryBatch
): void {
  if (mutation.batchToWrite) {
    writeRejoinRecoveryBatchMutation(
      transaction,
      firestore,
      datasetId,
      mutation.batchToWrite,
      previousBatch
    );
  }
  const changeCursorByDocument = new Map(
    mutation.changesToAppend.map(change => [
      `${change.documentType}:${change.documentId}`,
      change.cursor,
    ])
  );
  for (const document of mutation.documentsToWrite) {
    const lastChangeCursor = changeCursorByDocument.get(
      `${document.documentType}:${document.documentId}`
    );
    if (lastChangeCursor === undefined) {
      throw new Error(
        `Canonical rejoin write ${document.documentType}:${document.documentId} is missing its change publication.`
      );
    }
    transaction.set(
      canonicalDocumentRef(
        firestore,
        datasetId,
        document.documentType,
        document.documentId,
        version
      ),
      toFirestoreCanonicalDocument(document, lastChangeCursor)
    );
  }
  for (const change of mutation.changesToAppend) {
    transaction.set(
      changeRef(firestore, datasetId, change.cursor, version),
      toFirestoreCanonicalChange(change)
    );
  }
  if (mutation.nextCursor !== undefined) {
    transaction.set(cursorRef(firestore, datasetId), cursorRecord(mutation.nextCursor, version), {
      merge: true,
    });
  }
}

async function readRejoinRecoveryBatch<TPayload = unknown>(
  firestore: Firestore,
  datasetId: string,
  manifest: FirestoreRejoinRecoveryBatchManifestRecord<TPayload>
): Promise<RejoinRecoveryBatch<TPayload>> {
  const entrySnapshots = await getDocs(
    rejoinRecoveryEntriesCollection(firestore, datasetId, manifest.batchId)
  );
  return hydrateRejoinRecoveryBatch(
    manifest,
    entrySnapshots.docs.map(
      snapshot => snapshot.data() as FirestoreRejoinRecoveryEntryRecord<TPayload>
    )
  );
}

function hydrateRejoinRecoveryBatch<TPayload = unknown>(
  manifest: FirestoreRejoinRecoveryBatchManifestRecord<TPayload>,
  records: FirestoreRejoinRecoveryEntryRecord<TPayload>[]
): RejoinRecoveryBatch<TPayload> {
  assertValidManifestEntryIds(manifest.entryIds, manifest.batchId);
  const recordsById = new Map<string, FirestoreRejoinRecoveryEntryRecord<TPayload>>();
  for (const record of records) {
    if (recordsById.has(record.entryId)) {
      throw new Error(
        `Rejoin recovery batch ${manifest.batchId} has duplicate entry ${record.entryId}.`
      );
    }
    assertEntryOriginMatchesManifest(record, manifest);
    recordsById.set(record.entryId, record);
  }
  if (recordsById.size !== manifest.entryIds.length) {
    throw new Error(`Rejoin recovery batch ${manifest.batchId} has an invalid entry manifest.`);
  }

  const entries = manifest.entryIds.map(entryId => {
    const record = recordsById.get(entryId);
    if (!record) {
      throw new Error(`Rejoin recovery batch ${manifest.batchId} is missing entry ${entryId}.`);
    }
    return toRejoinRecoveryEntry(record);
  });
  return {
    batchId: manifest.batchId,
    datasetId: manifest.datasetId,
    revokedDeviceId: manifest.revokedDeviceId,
    submittedByDeviceId: manifest.submittedByDeviceId,
    submittedAt: manifest.submittedAt,
    status: getRejoinRecoveryBatchStatus(entries),
    entries,
  };
}

function writeRejoinRecoveryBatchMutation(
  transaction: Transaction,
  firestore: Firestore,
  datasetId: string,
  nextBatch: RejoinRecoveryBatch,
  previousBatch?: RejoinRecoveryBatch
): void {
  if (nextBatch.datasetId !== datasetId) {
    throw new Error('Rejoin recovery batch cannot cross Team dataset boundaries.');
  }
  assertValidManifestEntryIds(
    nextBatch.entries.map(entry => entry.entryId),
    nextBatch.batchId
  );

  if (!previousBatch) {
    transaction.set(
      rejoinRecoveryBatchRef(firestore, datasetId, nextBatch.batchId),
      toFirestoreRejoinRecoveryManifest(nextBatch)
    );
    for (const entry of nextBatch.entries) {
      transaction.set(
        rejoinRecoveryEntryRef(firestore, datasetId, nextBatch.batchId, entry.entryId),
        toFirestoreRejoinRecoveryEntry(nextBatch, entry)
      );
    }
    return;
  }

  assertBatchManifestAndEntriesAreImmutable(previousBatch, nextBatch);
  const previousEntries = new Map(
    previousBatch.entries.map(entry => [entry.entryId, entry] as const)
  );
  for (const entry of nextBatch.entries) {
    const previousEntry = previousEntries.get(entry.entryId)!;
    if (previousEntry.status === entry.status) continue;
    if (!isAllowedRejoinEntryStatusTransition(previousEntry.status, entry.status)) {
      throw new Error(
        `Invalid Rejoin recovery entry status transition: ${previousEntry.status} -> ${entry.status}.`
      );
    }
    transaction.set(
      rejoinRecoveryEntryRef(firestore, datasetId, nextBatch.batchId, entry.entryId),
      toFirestoreRejoinRecoveryEntry(nextBatch, entry)
    );
  }
}

function toFirestoreRejoinRecoveryManifest<TPayload>(
  batch: RejoinRecoveryBatch<TPayload>
): FirestoreRejoinRecoveryBatchManifestRecord<TPayload> {
  return {
    batchId: batch.batchId,
    datasetId: batch.datasetId,
    revokedDeviceId: batch.revokedDeviceId,
    submittedByDeviceId: batch.submittedByDeviceId,
    submittedAt: batch.submittedAt,
    entryIds: batch.entries.map(entry => entry.entryId),
  };
}

function toFirestoreRejoinRecoveryEntry<TPayload>(
  batch: RejoinRecoveryBatch<TPayload>,
  entry: RejoinRecoveryEntry<TPayload>
): FirestoreRejoinRecoveryEntryRecord<TPayload> {
  return {
    datasetId: batch.datasetId,
    batchId: batch.batchId,
    revokedDeviceId: batch.revokedDeviceId,
    submittedByDeviceId: batch.submittedByDeviceId,
    submittedAt: batch.submittedAt,
    entryId: entry.entryId,
    status: entry.status,
    document: structuredClone(entry.document),
  };
}

function toRejoinRecoveryEntry<TPayload>(
  record: FirestoreRejoinRecoveryEntryRecord<TPayload>
): RejoinRecoveryEntry<TPayload> {
  return {
    entryId: record.entryId,
    status: record.status,
    document: structuredClone(record.document),
  };
}

function assertEntryOriginMatchesManifest<TPayload>(
  record: FirestoreRejoinRecoveryEntryRecord<TPayload>,
  manifest: FirestoreRejoinRecoveryBatchManifestRecord<TPayload>
): void {
  if (
    record.datasetId !== manifest.datasetId ||
    record.batchId !== manifest.batchId ||
    record.revokedDeviceId !== manifest.revokedDeviceId ||
    record.submittedByDeviceId !== manifest.submittedByDeviceId ||
    record.submittedAt !== manifest.submittedAt ||
    !manifest.entryIds.includes(record.entryId)
  ) {
    throw new Error(
      `Rejoin recovery entry ${record.entryId} does not match batch ${manifest.batchId}.`
    );
  }
}

function assertValidManifestEntryIds(entryIds: string[], batchId: string): void {
  if (
    !Array.isArray(entryIds) ||
    entryIds.length === 0 ||
    entryIds.length > FIRESTORE_REJOIN_RECOVERY_ENTRY_LIMIT ||
    new Set(entryIds).size !== entryIds.length ||
    entryIds.some(entryId => typeof entryId !== 'string' || entryId.length === 0)
  ) {
    throw new Error(
      `Firebase Rejoin recovery batch ${batchId} must contain 1-${FIRESTORE_REJOIN_RECOVERY_ENTRY_LIMIT} unique entries.`
    );
  }
}

function assertBatchManifestAndEntriesAreImmutable(
  previousBatch: RejoinRecoveryBatch,
  nextBatch: RejoinRecoveryBatch
): void {
  if (
    previousBatch.batchId !== nextBatch.batchId ||
    previousBatch.datasetId !== nextBatch.datasetId ||
    previousBatch.revokedDeviceId !== nextBatch.revokedDeviceId ||
    previousBatch.submittedByDeviceId !== nextBatch.submittedByDeviceId ||
    previousBatch.submittedAt !== nextBatch.submittedAt ||
    previousBatch.entries.length !== nextBatch.entries.length
  ) {
    throw new Error('Rejoin recovery batch manifest is immutable after submission.');
  }
  for (let index = 0; index < previousBatch.entries.length; index += 1) {
    const previousEntry = previousBatch.entries[index];
    const nextEntry = nextBatch.entries[index];
    if (!previousEntry || !nextEntry) {
      throw new Error('Rejoin recovery batch entry manifest is invalid.');
    }
    if (
      previousEntry.entryId !== nextEntry.entryId ||
      JSON.stringify(previousEntry.document) !== JSON.stringify(nextEntry.document)
    ) {
      throw new Error(
        'Rejoin recovery entry identity and document are immutable after submission.'
      );
    }
  }
}

function isAllowedRejoinEntryStatusTransition(
  previousStatus: RejoinRecoveryEntry['status'],
  nextStatus: RejoinRecoveryEntry['status']
): boolean {
  return (
    (previousStatus === 'pending' && (nextStatus === 'imported' || nextStatus === 'held')) ||
    (previousStatus === 'held' && nextStatus === 'pending')
  );
}

function getRejoinRecoveryBatchStatus(
  entries: RejoinRecoveryEntry[]
): RejoinRecoveryBatch['status'] {
  const pendingCount = entries.filter(entry => entry.status === 'pending').length;
  if (pendingCount === entries.length) return 'pending';
  return pendingCount > 0 ? 'partially-reviewed' : 'completed';
}
