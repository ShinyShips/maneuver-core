import { stableJsonStringify } from '../portableDatasetRecoveryProtocol';
import { getAuth } from 'firebase/auth';
import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  query,
  runTransaction,
  where,
  type Firestore,
} from 'firebase/firestore';
import { assertCanonicalDocumentPayload } from '../canonicalDocumentValidation';
import type { CanonicalSyncDocument, RestoreReview, RestoreReviews, RestoreEdit } from '../types';
import {
  activeVersion,
  canonicalDocumentRef,
  changeRef,
  cursorRecord,
  cursorRef,
  fromFirestoreCanonicalDocument,
  membershipRef,
  ownerActorId,
  readCurrentCursor,
  sharedRestoreEventsCollection,
  toFirestoreCanonicalChange,
  toFirestoreCanonicalDocument,
  versionRoot,
  type FirestoreCanonicalDocumentRecord,
} from './firestoreDatasetContext';

export class FirestoreRestoreReviews implements RestoreReviews {
  constructor(private readonly db: Firestore) {}

  private items(datasetId: string, group: string) {
    return collection(versionRoot(this.db, datasetId, group), 'restore_reviews');
  }

  async stage(datasetId: string, group: string, conflicts: readonly CanonicalSyncDocument[]) {
    for (let start = 0; start < conflicts.length; start += 4) {
      await runTransaction(this.db, async tx => {
        for (const proposed of conflicts.slice(start, start + 4)) {
          assertCanonicalDocumentPayload(proposed);
          tx.set(doc(this.items(datasetId, group)), { state: 'pending', proposed });
        }
      });
    }
  }

  async submit(datasetId: string, deviceId: string, { submissionId, ...candidate }: RestoreEdit) {
    const ref = doc(this.items(datasetId, 'offline'), submissionId);
    const proposed: CanonicalSyncDocument = {
      ...candidate,
      datasetId,
      tombstone: false,
      revision: 1,
      updatedAt: Date.now(),
      updatedByDeviceId: deviceId,
    };
    assertCanonicalDocumentPayload(proposed);
    await runTransaction(this.db, async tx => {
      const existing = await tx.get(ref);
      if (existing.exists()) {
        if (
          existing.get('proposed.updatedByDeviceId') !== deviceId ||
          existing.get('proposed.documentId') !== candidate.documentId ||
          existing.get('proposed.documentType') !== candidate.documentType ||
          existing.get('proposed.scopeKey') !== candidate.scopeKey ||
          stableJsonStringify(existing.get('proposed.payload')) !==
            stableJsonStringify(candidate.payload)
        )
          throw new Error('Offline edit ID already used.');
        return;
      }
      tx.set(ref, { state: 'pending', proposed });
    });
  }

  async list(datasetId: string): Promise<RestoreReview[]> {
    const events = await getDocsFromServer(sharedRestoreEventsCollection(this.db, datasetId));
    const pointer = await getDocFromServer(cursorRef(this.db, datasetId));
    const version = activeVersion(pointer);
    const result: RestoreReview[] = [];
    // Published attempts remain reviewable after a subsequent restore.
    const groups = events.docs.map(row => row.id).filter(id => /^[A-Za-z0-9]{20}$/.test(id));
    for (const group of ['offline', ...groups]) {
      const rows = await getDocsFromServer(
        query(this.items(datasetId, group), where('state', '==', 'pending'))
      );
      for (const row of rows.docs) {
        const proposed = row.get('proposed') as CanonicalSyncDocument;
        let invalid = false;
        try {
          assertCanonicalDocumentPayload(proposed);
        } catch {
          invalid = true;
        }
        if (!version) throw new Error('Restore version missing.');
        const ref = canonicalDocumentRef(
          this.db,
          datasetId,
          proposed.documentType,
          proposed.documentId,
          version
        );
        const record = await getDocFromServer(ref);
        if (!record.exists())
          throw new Error('Cannot find the current record. Refresh before reviewing.');
        const current = fromFirestoreCanonicalDocument(
          record.data() as FirestoreCanonicalDocumentRecord
        );
        result.push({ datasetId, group, id: row.id, version, proposed, current, invalid });
      }
    }
    return result.sort((a, b) => a.proposed.updatedAt - b.proposed.updatedAt);
  }

  async decide(item: RestoreReview, decision: 'accept' | 'reject') {
    const { datasetId, group, id, version } = item;
    const user = getAuth(this.db.app).currentUser;
    if (!user) throw new Error('Sign in again to review this change.');
    const ref = doc(this.items(datasetId, group), id);
    const pointer = cursorRef(this.db, datasetId);
    await runTransaction(this.db, async tx => {
      const review = await tx.get(ref);
      if (review.get('state') !== 'pending') throw new Error('Already reviewed. Refresh the list.');
      const proposed = review.get('proposed') as CanonicalSyncDocument;
      if (decision === 'accept') assertCanonicalDocumentPayload(proposed);
      const { documentType, documentId } = proposed;
      const cursor = await tx.get(pointer);
      if (activeVersion(cursor) !== version)
        throw new Error('The team space changed. Refresh and compare again.');
      const target = canonicalDocumentRef(this.db, datasetId, documentType, documentId, version);
      const current = await tx.get(target);
      if (
        !current.exists() ||
        current.get('revision') !== item.current.revision ||
        documentId !== item.current.documentId ||
        documentType !== item.current.documentType
      )
        throw new Error('The team record changed. Refresh and compare again.');
      const actor = user.isAnonymous
        ? (await tx.get(membershipRef(this.db, datasetId, user.uid))).get('deviceId')
        : ownerActorId;
      const now = Date.now();
      tx.update(ref, {
        state: decision === 'accept' ? 'accepted' : 'rejected',
        decidedBy: actor,
        decidedAt: now,
        reviewedVersion: version,
        reviewedRevision: item.current.revision,
      });
      if (decision === 'reject') return;
      const revision = item.current.revision + 1;
      const next = readCurrentCursor(cursor) + 1;
      const document = {
        ...proposed,
        datasetId,
        revision,
        updatedAt: now,
        updatedByDeviceId: actor,
      };
      const change = toFirestoreCanonicalChange({
        datasetId,
        documentType,
        documentId,
        revision,
        cursor: next,
        changedAt: now,
        operation: document.tombstone ? 'tombstone' : 'upsert',
        authoritativeReplacement: { kind: 'restore-review', sourceId: group, entryId: id },
        document,
      });
      tx.set(target, toFirestoreCanonicalDocument(document, next));
      tx.set(changeRef(this.db, datasetId, next, version), change);
      tx.set(pointer, cursorRecord(next, version));
    });
  }
}
