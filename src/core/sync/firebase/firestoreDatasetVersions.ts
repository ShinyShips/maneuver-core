import { backupDigest, type ResumePoint, type UnfinishedRestore } from '../browserRestore';
import { FirestoreRestoreReviews } from './firestoreRestoreReviews';
import { getAuth } from 'firebase/auth';
import { FirebaseAuthenticatedAccess } from './firebaseAuthenticatedAccess';
import {
  listPitPhotoIds,
  parseBackup,
  type BackupPhoto,
  type BrowserBackup,
  type BackupCapture,
} from '../browserBackup';
import {
  doc,
  deleteField,
  collection,
  getCountFromServer,
  getDocFromServer,
  getDocsFromServer,
  runTransaction,
  query,
  where,
  orderBy,
  limit,
  writeBatch,
  serverTimestamp,
  type Firestore,
} from 'firebase/firestore';
import type { CanonicalSyncDocument, SharedRestoreEvent } from '../types';
import {
  activeVersion,
  canonicalDocumentRef,
  canonicalDocumentsCollection,
  changeRef,
  changesCollection,
  cursorRecord,
  cursorRef,
  datasetRef,
  fromFirestoreCanonicalDocument,
  type FirestoreCanonicalChangeRecord,
  operatorRef,
  ownerActorId,
  pitPhotoRef,
  pitPhotosCollection,
  readCurrentCursor,
  savePitPhoto,
  sharedRestoreEventRef,
  toFirestoreCanonicalChange,
  versionRoot,
  toPortableTeamDataset,
  type FirestoreTeamDatasetRecord,
  type FirestoreCanonicalDocumentRecord,
} from './firestoreDatasetContext';

interface VersionSnapshot {
  datasetId: string;
  cursor: number;
  version: string | null;
  documents: CanonicalSyncDocument[];
}

/** How many photos to transfer at once. */
const PHOTO_BATCH_SIZE = 5;

interface Attempt {
  datasetId: string;
  id: string;
}

interface Manifest {
  sourceVersion: string | null;
  sourceCursor: number;
  count: number;
  snapshotId: string;
  snapshotLabel: string;
  digest?: string;
  safetyCursor?: number;
  state: 'staging' | 'sealed' | 'published' | 'abandoned';
}

// Browser restore storage only. File validation and conflict decisions belong to the caller.
export class FirestoreDatasetVersions {
  readonly reviews: FirestoreRestoreReviews;
  constructor(private readonly db: Firestore) {
    this.reviews = new FirestoreRestoreReviews(db);
  }

  get source() {
    return this.db.app.options.projectId!;
  }
  get operatorId() {
    return getAuth(this.db.app).currentUser?.uid;
  }

  async capture(datasetId: string): Promise<BackupCapture> {
    const uid = this.operatorId;
    if (!uid) throw new Error('Sign in again to back up your team.');
    // Record the cutoff time for this backup. It isn't saved in the file. If the same
    // person starts another backup, this one is no longer valid.
    const marker = doc(datasetRef(this.db, datasetId), 'backup_cutoffs', uid);
    const nonce = crypto.randomUUID();
    const boundary = await runTransaction(this.db, async tx => {
      const cursor = await tx.get(cursorRef(this.db, datasetId));
      tx.set(marker, { nonce, cutoff: serverTimestamp() });
      return { version: activeVersion(cursor), cursor: readCurrentCursor(cursor) };
    });
    const dataset = await getDocFromServer(datasetRef(this.db, datasetId));
    const snapshot = await this.read(datasetId);
    const receipt = await getDocFromServer(marker);
    if (
      !dataset.exists() ||
      dataset.metadata.hasPendingWrites ||
      receipt.metadata.hasPendingWrites ||
      receipt.get('nonce') !== nonce ||
      snapshot.cursor !== boundary.cursor ||
      snapshot.version !== boundary.version ||
      uid !== this.operatorId
    )
      throw new Error('The team space changed during backup. Try again.');
    return {
      ...snapshot,
      photos: await this.readPhotos(datasetId, listPitPhotoIds(snapshot.documents)),
      source: this.source,
      cutoff: Math.floor(receipt.get('cutoff').toMillis()),
      dataset: toPortableTeamDataset(dataset.data() as FirestoreTeamDatasetRecord),
    };
  }

  private async readPhotos(datasetId: string, photoIds: readonly string[]): Promise<BackupPhoto[]> {
    const photos: BackupPhoto[] = [];
    for (let start = 0; start < photoIds.length; start += PHOTO_BATCH_SIZE) {
      const rows = await Promise.all(
        photoIds
          .slice(start, start + PHOTO_BATCH_SIZE)
          .map(photoId => getDocFromServer(pitPhotoRef(this.db, datasetId, photoId)))
      );
      for (const row of rows) {
        if (!row.exists()) continue;
        const { photoId, scopeKey, teamNumber, data } = row.data() as BackupPhoto;
        photos.push({ photoId, scopeKey, teamNumber, data });
      }
    }
    return photos;
  }

  async savePhotos(datasetId: string, photos: readonly BackupPhoto[]): Promise<void> {
    for (let start = 0; start < photos.length; start += PHOTO_BATCH_SIZE) {
      await Promise.all(
        photos
          .slice(start, start + PHOTO_BATCH_SIZE)
          .map(photo => savePitPhoto(this.db, datasetId, photo, ownerActorId))
      );
    }
  }

  async read(datasetId: string): Promise<VersionSnapshot> {
    const ref = cursorRef(this.db, datasetId);
    const before = await getDocFromServer(ref);
    const version = activeVersion(before);
    const cursor = readCurrentCursor(before);
    const records = await getDocsFromServer(
      canonicalDocumentsCollection(this.db, datasetId, version)
    );
    const after = await getDocFromServer(ref);
    if (
      !before.exists() ||
      !after.exists() ||
      [before, records, after].some(s => s.metadata.hasPendingWrites) ||
      activeVersion(after) !== version ||
      readCurrentCursor(after) !== cursor
    ) {
      throw new Error('The team dataset changed during the read. Retry the snapshot.');
    }
    return {
      datasetId,
      version,
      cursor,
      documents: records.docs.map(row =>
        fromFirestoreCanonicalDocument(row.data() as FirestoreCanonicalDocumentRecord)
      ),
    };
  }

  // Read every change, because the final records alone can hide edits made in between.
  // Stop at the snapshot's cursor. Later changes make the switch fail and retry instead.
  async readChanges(
    snapshot: VersionSnapshot,
    afterCursor: number
  ): Promise<CanonicalSyncDocument[]> {
    const rows = await getDocsFromServer(
      query(
        changesCollection(this.db, snapshot.datasetId, snapshot.version),
        where('cursor', '>', afterCursor),
        where('cursor', '<=', snapshot.cursor),
        orderBy('cursor', 'asc')
      )
    );
    if (rows.metadata.hasPendingWrites || rows.size !== snapshot.cursor - afterCursor)
      throw new Error('Cannot verify all submissions since the safety backup. Retry the restore.');
    return rows.docs.map((row, index) => {
      const change = row.data() as FirestoreCanonicalChangeRecord;
      if (
        change.cursor !== afterCursor + index + 1 ||
        change.document.datasetId !== snapshot.datasetId
      )
        throw new Error('Unexpected change history. Check the team space before restoring.');
      return fromFirestoreCanonicalDocument(change.document);
    });
  }

  async repair(
    { datasetId, cursor, version }: VersionSnapshot,
    snapshotId: string,
    snapshotLabel: string,
    row: CanonicalSyncDocument
  ): Promise<'activated' | 'changed'> {
    const pointer = cursorRef(this.db, datasetId);
    const { documentId, documentType, revision } = row;
    const target = canonicalDocumentRef(this.db, datasetId, documentType, documentId, version);
    const eventId = 'browser-repair-' + crypto.randomUUID();
    const event = sharedRestoreEventRef(this.db, datasetId, eventId);
    const next = cursor + 1;
    if (!Number.isSafeInteger(next)) throw new Error('Invalid repair cursor.');
    try {
      return await runTransaction(this.db, async tx => {
        const head = await tx.get(pointer);
        if (activeVersion(head) !== version || readCurrentCursor(head) !== cursor) return 'changed';
        const before = await tx.get(target);
        if (
          !before.get('tombstone') ||
          before.get('revision') + 1 !== revision ||
          before.get('scopeKey') !== row.scopeKey
        )
          return 'changed';
        const occurredAt = Date.now();
        const notice: SharedRestoreEvent = {
          eventId,
          occurredAt,
          snapshotId,
          snapshotLabel,
          actorDeviceId: ownerActorId,
          actorDisplayName: 'Team owner',
        };
        const change = toFirestoreCanonicalChange({
          datasetId,
          documentId,
          documentType,
          revision,
          cursor: next,
          changedAt: occurredAt,
          operation: 'upsert',
          authoritativeReplacement: { kind: 'restore', sourceId: eventId },
          document: { ...row, datasetId, updatedAt: occurredAt, updatedByDeviceId: ownerActorId },
        });
        tx.set(target, change.document);
        tx.set(changeRef(this.db, datasetId, next, version), change);
        tx.set(pointer, { ...cursorRecord(next, version), lastRepairCursor: next });
        tx.set(event, notice);
        return 'activated';
      });
    } catch (error) {
      // The notice is created atomically, even if the commit response was lost.
      if ((await getDocFromServer(event)).exists()) return 'activated';
      throw error;
    }
  }

  // The reconciled projection must include tombstones for removed records.
  async stage(
    source: VersionSnapshot,
    snapshotId: string,
    snapshotLabel: string,
    replacement: readonly CanonicalSyncDocument[] = source.documents,
    conflicts: readonly CanonicalSyncDocument[] = [],
    point?: ResumePoint,
    importKey?: string
  ): Promise<Attempt> {
    const { datasetId, version, cursor } = source;
    const key = (d: CanonicalSyncDocument) => d.documentType + '_' + d.documentId;
    const keys = new Set(replacement.map(key));
    if (
      keys.size !== replacement.length ||
      replacement.some(d => d.datasetId !== datasetId) ||
      source.documents.some(d => !keys.has(key(d))) ||
      !Number.isSafeInteger(cursor + replacement.length)
    ) {
      throw new Error('Invalid or incomplete replacement dataset.');
    }
    const ref = doc(collection(datasetRef(this.db, datasetId), 'versions'));
    const manifest: Manifest = {
      sourceVersion: version,
      sourceCursor: cursor,
      count: replacement.length,
      snapshotId,
      snapshotLabel,
      state: 'staging',
      ...(point ? { digest: point.digest, safetyCursor: point.safetyCursor } : {}),
    };
    await runTransaction(this.db, async tx => {
      if (importKey) {
        const root = datasetRef(this.db, datasetId);
        if ((await tx.get(root)).get('importKey') !== importKey)
          throw new Error('Import changed. Check unfinished imports again.');
        tx.update(root, { importKey: importKey.slice(0, 64) + ref.id });
      }
      if (point?.previousId) {
        const previous = versionRoot(this.db, datasetId, point.previousId);
        const prior = await tx.get(previous);
        if (
          !['staging', 'sealed'].includes(prior.get('state')) ||
          prior.get('digest') !== point.digest ||
          prior.get('sourceVersion') !== version ||
          prior.get('safetyCursor') !== point.safetyCursor
        )
          throw new Error('This attempt changed. Check unfinished restores again.');
        tx.update(previous, { state: 'abandoned' });
      }
      tx.set(ref, manifest);
    });
    // Bound both request size and the number of paired rule lookups.
    for (let start = 0; start < replacement.length; start += 4) {
      const rows = replacement.slice(start, start + 4);
      await runTransaction(this.db, async tx => {
        rows.forEach((document, index) => {
          const { documentId, documentType, revision, updatedAt, tombstone } = document;
          const change = toFirestoreCanonicalChange({
            datasetId,
            documentId,
            documentType,
            revision,
            changedAt: updatedAt,
            cursor: cursor + start + index + 1,
            operation: tombstone ? 'tombstone' : 'upsert',
            authoritativeReplacement: { kind: 'restore', sourceId: snapshotId },
            document,
          });
          tx.set(
            canonicalDocumentRef(this.db, datasetId, documentType, documentId, ref.id),
            change.document
          );
          tx.set(changeRef(this.db, datasetId, change.cursor, ref.id), change);
        });
      });
    }
    await this.reviews.stage(datasetId, ref.id, conflicts);
    await runTransaction(this.db, async tx => {
      tx.update(ref, { state: 'sealed' });
    });
    return { datasetId, id: ref.id };
  }

  async abandon({ datasetId, id }: Attempt) {
    await runTransaction(this.db, async tx => {
      tx.update(versionRoot(this.db, datasetId, id), { state: 'abandoned' });
    });
  }

  async unfinished(datasetId: string): Promise<UnfinishedRestore[]> {
    const refs = collection(datasetRef(this.db, datasetId), 'versions');
    const items = await getDocsFromServer(
      query(refs, where('state', 'in', ['staging', 'sealed', 'abandoned']))
    );
    return items.docs.map(row => ({ ...row.data(), datasetId, id: row.id }) as UnfinishedRestore);
  }

  async discard({ datasetId, id }: Attempt) {
    const ref = versionRoot(this.db, datasetId, id);
    await runTransaction(this.db, async tx => {
      const state = (await tx.get(ref)).get('state');
      if (state === 'abandoned' || state === 'cleaned') return;
      if (!['staging', 'sealed'].includes(state))
        throw new Error('Cannot discard a published version.');
      tx.update(ref, { state: 'abandoned' });
    });
    // Once abandoned, staging and publication are forbidden. A retry starts
    // at the first remaining row, even after an ambiguous batch response.
    for (const name of ['documents', 'document_changes', 'restore_reviews']) {
      while (true) {
        if ((await getDocFromServer(ref)).get('state') === 'cleaned') return;
        const page = await getDocsFromServer(query(collection(ref, name), limit(20)));
        if (page.empty) break;
        const batch = writeBatch(this.db);
        for (const row of page.docs) batch.delete(row.ref);
        await batch.commit();
      }
    }
    await runTransaction(this.db, async tx => {
      if ((await tx.get(ref)).get('state') === 'abandoned') tx.update(ref, { state: 'cleaned' });
    });
  }

  async pendingImports() {
    if (!this.operatorId) throw new Error('Sign in to check unfinished imports.');
    const roots = await getDocsFromServer(
      query(collection(this.db, 'datasets'), where('ownerUid', '==', this.operatorId))
    );
    return roots.docs
      .filter(row => row.get('importPending'))
      .map(row => ({
        datasetId: row.id,
        displayName: String(row.get('displayName')),
        createdAt: Number(row.get('createdAt')),
        discarding: row.get('importKey') === 'discarding',
      }));
  }

  async discardImport(datasetId: string) {
    const root = datasetRef(this.db, datasetId);
    const owner = this.operatorId;
    if (!owner) throw new Error('Sign in to discard an import.');
    await runTransaction(this.db, async tx => {
      const pending = await tx.get(root);
      if (!pending.get('importPending') || pending.get('ownerUid') !== owner)
        throw new Error('This import is no longer pending.');
      tx.update(root, { importKey: 'discarding' });
    });
    for (const item of await this.unfinished(datasetId)) await this.discard(item);
    while (true) {
      const page = await getDocsFromServer(
        query(pitPhotosCollection(this.db, datasetId), limit(20))
      );
      if (page.empty) break;
      const batch = writeBatch(this.db);
      for (const row of page.docs) batch.delete(row.ref);
      await batch.commit();
    }
    await runTransaction(this.db, async tx => {
      if ((await tx.get(root)).get('importKey') !== 'discarding')
        throw new Error('This import is no longer pending.');
      tx.delete(cursorRef(this.db, datasetId));
      tx.delete(operatorRef(this.db, datasetId, owner));
      tx.delete(root);
    });
  }

  async createFromBackup(input: BrowserBackup, operatorDeviceId: string, resumeImportId?: string) {
    // Never open the source project or reuse its identities, grants or cursor.
    const file = parseBackup(JSON.stringify(input));
    const { snapshot } = file;
    const digest = await backupDigest(file);
    const { displayName, teamNumber, season } = snapshot.dataset;
    const owner = this.operatorId;
    if (!owner) throw new Error('Sign in to create a space from backup.');
    const access = new FirebaseAuthenticatedAccess(getAuth(this.db.app), this.db);
    let importKey = digest;
    const openPending = async (datasetId: string) => {
      const root = await getDocFromServer(datasetRef(this.db, datasetId));
      const stored = root.data() as FirestoreTeamDatasetRecord;
      if (
        !stored?.importPending ||
        stored.ownerUid !== owner ||
        stored.importKey?.slice(0, 64) !== digest
      )
        throw new Error('Choose the original backup for a pending import.');
      importKey = stored.importKey;
      for (const item of await this.unfinished(datasetId)) {
        if (item.state === 'abandoned' || item.id === importKey.slice(64)) await this.discard(item);
      }
      return toPortableTeamDataset(stored);
    };
    const dataset = resumeImportId
      ? await openPending(resumeImportId)
      : await access.createDataset({ displayName, teamNumber, season, operatorDeviceId }, digest);
    const { datasetId, createdAt } = dataset;
    const documents = snapshot.documents.map(row => ({
      ...row,
      datasetId,
      revision: 1,
      updatedAt: createdAt,
      updatedByDeviceId: ownerActorId,
    }));
    await this.savePhotos(datasetId, file.photos);
    const attempt = await this.stage(
      { datasetId, version: null, cursor: 0, documents: [] },
      'browser-' + snapshot.snapshotId,
      snapshot.snapshotLabel,
      documents,
      [],
      undefined,
      importKey
    );
    if (this.operatorId !== owner) throw new Error('The signed-in owner changed during import.');
    try {
      if ((await this.activate(attempt, true)) !== 'activated')
        throw new Error('Import could not be published.');
    } catch (error) {
      // A lost commit response must not create a second destination or invite.
      const pointer = await getDocFromServer(cursorRef(this.db, datasetId));
      if (activeVersion(pointer) !== attempt.id) throw error;
    }
    return dataset;
  }

  async activate({ datasetId, id }: Attempt, importing = false): Promise<'activated' | 'changed'> {
    const ref = versionRoot(this.db, datasetId, id);
    const pointer = cursorRef(this.db, datasetId);
    const initial = await getDocFromServer(ref);
    if (initial.get('state') === 'sealed') {
      // Sealed rows are immutable. Paired writes and unique bounded cursor IDs
      // make these counts a completeness check outside the short transaction.
      const counts = await Promise.all([
        getCountFromServer(canonicalDocumentsCollection(this.db, datasetId, id)),
        getCountFromServer(changesCollection(this.db, datasetId, id)),
      ]);
      if (counts.some(c => c.data().count !== initial.get('count'))) {
        throw new Error('Staged restore is incomplete.');
      }
    } else if (initial.get('state') !== 'published') {
      throw new Error('Restore attempt is not sealed.');
    }
    return runTransaction(this.db, async tx => {
      const [current, attempt] = await Promise.all([tx.get(pointer), tx.get(ref)]);
      const manifest = attempt.data() as Manifest;
      if (manifest.state === 'published' && activeVersion(current) === id) return 'activated';
      if (
        manifest.state !== 'sealed' ||
        activeVersion(current) !== manifest.sourceVersion ||
        readCurrentCursor(current) !== manifest.sourceCursor
      )
        return 'changed';
      const notice: SharedRestoreEvent = {
        eventId: id,
        occurredAt: Date.now(),
        actorDeviceId: ownerActorId,
        actorDisplayName: 'Team owner',
        snapshotId: manifest.snapshotId,
        snapshotLabel: manifest.snapshotLabel,
      };
      if (importing) {
        const root = datasetRef(this.db, datasetId);
        if ((await tx.get(root)).get('importKey')?.slice(64) !== id)
          throw new Error('Import was superseded or discarded.');
        tx.update(root, { importPending: deleteField(), importKey: deleteField() });
      }
      tx.update(ref, { state: 'published' });
      tx.set(pointer, cursorRecord(manifest.sourceCursor + manifest.count, id));
      tx.set(sharedRestoreEventRef(this.db, datasetId, id), notice);
      return 'activated';
    });
  }
}
