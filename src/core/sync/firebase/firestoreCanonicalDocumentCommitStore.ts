import { getAuth } from 'firebase/auth';
import { isPermissionDenied } from './firebaseAuthenticatedAccess';
import { runTransaction, type Transaction, type Firestore } from 'firebase/firestore';
import type {
  CanonicalDocumentCommitDecider,
  CanonicalDocumentCommitPlan,
  CanonicalDocumentCommitRequest,
  CanonicalDocumentCommitStore,
} from '../officialSyncProtocol';
import type { CanonicalSyncDocument, JoinedDeviceIdentity, PushDocumentsResult } from '../types';
import {
  canonicalDocumentRef,
  changeRef,
  activeVersion,
  cursorRecord,
  cursorRef,
  deviceRef,
  fromFirestoreCanonicalDocument,
  readActiveDatasetMutation,
  readCurrentCursor,
  toFirestoreCanonicalChange,
  toFirestoreCanonicalDocument,
} from './firestoreDatasetContext';

export interface PulledHead {
  version: string | null;
  cursor: number;
  // Only a completed, authenticated pull can authorize an optimistic attempt.
  scoutDeviceId?: string;
}

export class FirestoreCanonicalDocumentCommitStore implements CanonicalDocumentCommitStore {
  constructor(
    private readonly firestore: Firestore,
    private readonly pulledVersions: Map<string, PulledHead> = new Map()
  ) {}

  async withTransaction<TPayload = unknown>(
    request: CanonicalDocumentCommitRequest,
    decide: CanonicalDocumentCommitDecider<TPayload>
  ): Promise<PushDocumentsResult<TPayload>> {
    const head = this.pulledVersions.get(request.datasetId);
    // Consume the hint even for multi-document batches. A subsequent batch
    // must not reuse the cursor that preceded an earlier publication.
    if (head?.scoutDeviceId) {
      this.pulledVersions.set(request.datasetId, { version: head.version, cursor: head.cursor });
    }
    if (
      head?.scoutDeviceId &&
      head.scoutDeviceId === request.deviceId &&
      getAuth(this.firestore.app).currentUser?.isAnonymous &&
      request.targets.length === 1 &&
      request.targets[0]?.documentType === 'match-scouting-entry' &&
      !request.targets[0].requiresExistingRevision
    ) {
      // An anonymous client can only publish revision one to a missing target.
      // Rules also require a new change above the current cursor, the same
      // version, active membership and no mutation lock. An intervening write
      // rejects the entire attempt. Never speculate for privileged callers.
      try {
        return await runTransaction(this.firestore, async transaction => {
          const device = await transaction.get(
            deviceRef(this.firestore, request.datasetId, request.deviceId)
          );
          const plan = decide({
            device: device.data() as JoinedDeviceIdentity | undefined,
            cursor: head.cursor,
            existingDocuments: [undefined],
          });
          return this.publish(transaction, request, plan, head.version, head.cursor, true);
        });
      } catch (error) {
        // Existing reports, lost acknowledgments, contention and revocation
        // need the full protocol. Propagate network failures without retrying.
        if (!isPermissionDenied(error)) throw error;
      }
    }

    return runTransaction(this.firestore, async transaction => {
      const activeDatasetMutation = await readActiveDatasetMutation(
        transaction,
        this.firestore,
        request.datasetId
      );
      const deviceSnapshot = await transaction.get(
        deviceRef(this.firestore, request.datasetId, request.deviceId)
      );
      const cursorSnapshot = await transaction.get(cursorRef(this.firestore, request.datasetId));
      const version = activeVersion(cursorSnapshot);
      if (
        head !== undefined &&
        (head.version !== version ||
          (cursorSnapshot.data()?.lastRepairCursor ?? 0) > head.cursor)
      ) {
        throw new Error('The space was restored during sync. Retry to check your offline work.');
      }
      const documentReferences = request.targets.map(target =>
        canonicalDocumentRef(
          this.firestore,
          request.datasetId,
          target.documentType,
          target.documentId,
          version
        )
      );
      const existingDocuments: Array<CanonicalSyncDocument<TPayload> | undefined> = [];

      for (const documentReference of documentReferences) {
        const snapshot = await transaction.get(documentReference);
        existingDocuments.push(
          snapshot.exists()
            ? fromFirestoreCanonicalDocument(snapshot.data() as CanonicalSyncDocument<TPayload>)
            : undefined
        );
      }

      const plan = decide({
        ...(activeDatasetMutation === undefined ? {} : { activeDatasetMutation }),
        device: deviceSnapshot.data() as JoinedDeviceIdentity | undefined,
        cursor: readCurrentCursor(cursorSnapshot),
        existingDocuments,
      });

      return this.publish(
        transaction,
        request,
        plan,
        version,
        readCurrentCursor(cursorSnapshot),
        head !== undefined
      );
    });
  }

  private publish<TPayload>(
    transaction: Transaction,
    request: CanonicalDocumentCommitRequest,
    plan: CanonicalDocumentCommitPlan<TPayload>,
    version: string | null,
    before: number,
    pulled: boolean
  ): PushDocumentsResult<TPayload> {
    const changeCursorByDocument = new Map(
      plan.changesToAppend.map(change => [
        `${change.documentType}:${change.documentId}`,
        change.cursor,
      ])
    );
    for (const document of plan.documentsToWrite) {
      const lastChangeCursor = changeCursorByDocument.get(
        `${document.documentType}:${document.documentId}`
      );
      if (lastChangeCursor === undefined) {
        throw new Error(
          `Canonical write ${document.documentType}:${document.documentId} is missing its change publication.`
        );
      }
      transaction.set(
        canonicalDocumentRef(
          this.firestore,
          request.datasetId,
          document.documentType,
          document.documentId,
          version
        ),
        toFirestoreCanonicalDocument(document, lastChangeCursor)
      );
    }
    for (const change of plan.changesToAppend) {
      transaction.set(
        changeRef(this.firestore, request.datasetId, change.cursor, version),
        toFirestoreCanonicalChange(change)
      );
    }
    if (plan.nextCursor !== before) {
      transaction.set(
        cursorRef(this.firestore, request.datasetId),
        cursorRecord(plan.nextCursor, version),
        { merge: true }
      );
    }

    // Only the successful transaction attempt can certify a contiguous publication.
    if (
      pulled &&
      plan.changesToAppend.length === 1 &&
      plan.changesToAppend[0]!.cursor === before + 1 &&
      plan.nextCursor === before + 1
    ) {
      return { ...plan.result, appendedAfterCursor: before };
    }
    return plan.result;
  }
}
