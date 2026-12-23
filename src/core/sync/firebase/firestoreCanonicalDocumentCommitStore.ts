import { runTransaction, type Firestore } from 'firebase/firestore';
import type {
  CanonicalDocumentCommitDecider,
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

export class FirestoreCanonicalDocumentCommitStore implements CanonicalDocumentCommitStore {
  constructor(
    private readonly firestore: Firestore,
    private readonly pulledVersions: ReadonlyMap<
      string,
      { version: string | null; cursor: number }
    > = new Map()
  ) {}

  async withTransaction<TPayload = unknown>(
    request: CanonicalDocumentCommitRequest,
    decide: CanonicalDocumentCommitDecider<TPayload>
  ): Promise<PushDocumentsResult<TPayload>> {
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
      const pulledVersion = this.pulledVersions.get(request.datasetId);
      if (
        pulledVersion !== undefined &&
        (pulledVersion.version !== version ||
          (cursorSnapshot.data()?.lastRepairCursor ?? 0) > pulledVersion.cursor)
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
      if (plan.nextCursor !== readCurrentCursor(cursorSnapshot)) {
        transaction.set(
          cursorRef(this.firestore, request.datasetId),
          cursorRecord(plan.nextCursor, version),
          { merge: true }
        );
      }

      // Only the successful transaction attempt can certify a contiguous publication.
      const before = readCurrentCursor(cursorSnapshot);
      if (
        pulledVersion !== undefined &&
        plan.changesToAppend.length === 1 &&
        plan.changesToAppend[0]!.cursor === before + 1 &&
        plan.nextCursor === before + 1
      ) {
        return { ...plan.result, appendedAfterCursor: before };
      }
      return plan.result;
    });
  }
}
