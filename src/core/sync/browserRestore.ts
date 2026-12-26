import {
  makeBackup,
  parseBackup,
  type BackupCapture,
  type BackupPhoto,
  type BrowserBackup,
} from './browserBackup';
import {
  createPortableDatasetRestorePlan,
  stableJsonStringify,
} from './portableDatasetRestorePlan';
import { createCanonicalDocumentKey } from './canonicalDocumentIdentity';
import type { CanonicalSyncDocument, TeamDataset, RestoreReviews } from './types';

type Snapshot = Pick<BackupCapture, 'cursor' | 'version' | 'documents'> & { datasetId: string };
type Attempt = { datasetId: string; id: string };
export type ResumePoint = { digest: string; safetyCursor: number; previousId?: string };
export type UnfinishedRestore = Attempt & {
  snapshotLabel: string;
  state: 'staging' | 'sealed' | 'abandoned';
  digest?: string;
  safetyCursor?: number;
  sourceVersion: string | null;
};
export async function backupDigest(file: BrowserBackup) {
  const bytes = new TextEncoder().encode(stableJsonStringify(file));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
export interface BrowserRestoreStore {
  unfinished?(datasetId: string): Promise<UnfinishedRestore[]>;
  discard?(attempt: Attempt): Promise<void>;
  readonly reviews?: RestoreReviews;
  readonly source: string;
  readonly operatorId: string | undefined;
  capture(datasetId: string): Promise<BackupCapture>;
  read(datasetId: string): Promise<Snapshot>;
  /** Adds photos the space no longer has. */
  savePhotos?(datasetId: string, photos: readonly BackupPhoto[]): Promise<void>;
  readChanges(snapshot: Snapshot, afterCursor: number): Promise<CanonicalSyncDocument[]>;
  repair?(
    source: Snapshot,
    snapshotId: string,
    label: string,
    document: CanonicalSyncDocument
  ): Promise<'activated' | 'changed'>;
  stage(
    source: Snapshot,
    id: string,
    label: string,
    rows: CanonicalSyncDocument[],
    conflicts: CanonicalSyncDocument[],
    point?: ResumePoint
  ): Promise<Attempt>;
  activate(attempt: Attempt): Promise<'changed' | 'activated'>;
  abandon(attempt: Attempt): Promise<void>;
}

type Destination = Pick<TeamDataset, 'datasetId' | 'displayName'>;
const key = (row: CanonicalSyncDocument) =>
  createCanonicalDocumentKey(row.documentType, row.documentId);

export function checkDestination(
  store: BrowserRestoreStore,
  target: Destination,
  file: BrowserBackup
) {
  if (file.source !== store.source || file.snapshot.dataset.datasetId !== target.datasetId)
    throw new Error(
      'This backup belongs to a different team space. Choose a backup from this space.'
    );
}

function recordContent(row: CanonicalSyncDocument) {
  return stableJsonStringify([row.scopeKey, row.tombstone, row.payload]);
}

// Decide what happens to a record that changed while the restore was being prepared. A report that
// was added and then deleted stays deleted. Only the owner's backup file can undo a deletion.
function reconcileHistory(
  saved: CanonicalSyncDocument | undefined,
  history: CanonicalSyncDocument[]
) {
  let selected = saved;
  const conflicts = new Map<string, CanonicalSyncDocument>();
  let previous: CanonicalSyncDocument | undefined;
  for (const row of history) {
    const content = recordContent(row);
    const creation = row.revision === 1 || previous?.tombstone;
    previous = row;
    if (selected && recordContent(selected) === content) continue;
    if (!saved && row.tombstone) {
      selected = undefined;
      continue;
    }
    const payload = row.payload as {
      isCorrected?: boolean;
      correctionCount?: number;
      lastCorrectedAt?: number;
    } | null;
    if (
      !saved &&
      creation &&
      !row.tombstone &&
      row.documentType !== 'scout-profile' &&
      !payload?.isCorrected &&
      !payload?.correctionCount &&
      !payload?.lastCorrectedAt
    ) {
      selected = row;
      continue;
    }
    if (!conflicts.has(content)) conflicts.set(content, row);
  }
  return { selected, conflicts: [...conflicts.values()] };
}

// Compare with the first safety backup on every retry, so no change made since then is missed.
// Conflicting edits are saved for review before the restored version goes live.
async function reconcile(
  store: BrowserRestoreStore,
  boundary: BackupCapture,
  live: Snapshot,
  file: BrowserBackup
) {
  if (live.version !== boundary.version || live.cursor < boundary.cursor)
    throw new Error('Another restore changed this space. Start again with a new safety backup.');
  const conflicts: CanonicalSyncDocument[] = [];
  const desired = new Map(file.snapshot.documents.map(row => [key(row), row]));
  const changes =
    live.cursor === boundary.cursor ? [] : await store.readChanges(live, boundary.cursor);
  const seen = new Map(boundary.documents.map(row => [key(row), row]));
  const histories = new Map<string, CanonicalSyncDocument[]>();
  for (const row of changes) {
    const id = key(row);
    seen.set(id, row);
    const history = histories.get(id) ?? [];
    history.push(row);
    histories.set(id, history);
  }
  if (
    seen.size !== live.documents.length ||
    live.documents.some(row => seen.get(key(row))?.revision !== row.revision)
  )
    throw new Error('The live dataset changed unexpectedly. Check the space before retrying.');
  for (const [id, history] of histories) {
    const result = reconcileHistory(desired.get(id), history);
    if (result.selected) desired.set(id, result.selected);
    conflicts.push(...result.conflicts);
  }
  const rows = createPortableDatasetRestorePlan({
    datasetId: live.datasetId,
    currentDocuments: live.documents,
    currentCursor: live.cursor,
    snapshot: { ...file.snapshot, documents: [...desired.values()] },
    actorDeviceId: 'team-owner',
    actorDisplayName: 'Team owner',
    occurredAt: Date.now(),
    eventId: crypto.randomUUID(),
  }).restoredDocuments;
  return { rows, conflicts };
}

// Find out whether the only difference is one deleted match, which can be written back directly.
// Any other difference needs a full new version.
function singleDeletedMatch(boundary: BackupCapture, file: BrowserBackup) {
  const saved = new Map(file.snapshot.documents.map(row => [key(row), row]));
  if (saved.size !== boundary.documents.length) return;
  let repair: CanonicalSyncDocument | undefined;
  for (const live of boundary.documents) {
    const row = saved.get(key(live));
    if (!row || row.scopeKey !== live.scopeKey) return;
    if (recordContent(row) === recordContent(live)) continue;
    if (repair || row.documentType !== 'match-scouting-entry' || row.tombstone || !live.tombstone)
      return;
    repair = { ...row, revision: live.revision + 1 };
  }
  return repair;
}

export async function prepareRestore(
  store: BrowserRestoreStore,
  target: Destination,
  input: BrowserBackup,
  name: string,
  resume?: UnfinishedRestore
) {
  const owner = store.operatorId;
  const file = parseBackup(JSON.stringify(input));
  checkDestination(store, target, file);
  if (!owner || name !== target.displayName) throw new Error('Enter the exact team space name.');
  const { datasetId } = target;
  const digest = await backupDigest(file);
  if (
    resume &&
    (resume.datasetId !== datasetId ||
      resume.digest !== digest ||
      resume.state === 'abandoned' ||
      resume.safetyCursor === undefined)
  )
    throw new Error('Select the original backup file for this unfinished restore.');
  const boundary = await store.capture(datasetId);
  if (
    resume &&
    (boundary.version !== resume.sourceVersion || boundary.cursor < (resume.safetyCursor ?? 0))
  )
    throw new Error('Another restore changed this space. Discard this attempt.');
  const safetyCursor = resume?.safetyCursor ?? boundary.cursor;
  let previousId = resume?.id;
  if (
    boundary.dataset.datasetId !== datasetId ||
    boundary.dataset.displayName !== name ||
    boundary.dataset.createdAt !== file.snapshot.dataset.createdAt ||
    boundary.source !== file.source ||
    boundary.cursor < file.snapshot.cursor ||
    store.operatorId !== owner
  )
    throw new Error('The destination or signed-in owner changed. Check the space and backup.');
  const safety = makeBackup(boundary);
  const expires = Date.now() + 10 * 60 * 1000;
  let used = false;
  function checkSession() {
    if (store.operatorId !== owner || Date.now() >= expires)
      throw new Error('Restore authorization expired. Start again.');
  }
  return {
    safety,
    async commit(confirm: 'saved' | 'emergency') {
      if (used || !['saved', 'emergency'].includes(confirm))
        throw new Error('Start a new restore and confirm the safety backup.');
      used = true;
      checkSession();
      // First, so that no restored report names a photo the space doesn't have.
      await store.savePhotos?.(datasetId, file.photos);
      if (!resume && store.repair) {
        checkSession();
        const match = singleDeletedMatch(boundary, file);
        if (
          match &&
          (await store.repair(
            { ...boundary, datasetId },
            'browser-' + file.snapshot.snapshotId,
            file.snapshot.snapshotLabel,
            match
          )) === 'activated'
        )
          return;
        // Something changed in the meantime, so do a full restore. Compare with the
        // first safety backup to include every change since then.
      }
      for (let retry = 0; retry < 3; retry++) {
        checkSession();
        const current = await store.read(datasetId);
        const { rows, conflicts } = await reconcile(
          store,
          { ...boundary, cursor: safetyCursor },
          current,
          file
        );
        checkSession();
        let attempt: Attempt;
        try {
          attempt = await store.stage(
            current,
            'browser-' + file.snapshot.snapshotId,
            file.snapshot.snapshotLabel,
            rows,
            conflicts,
            { digest, safetyCursor, previousId }
          );
          previousId = undefined;
        } catch (error) {
          if ((error as { code?: string })?.code === 'permission-denied') {
            const latest = await store.read(datasetId);
            if (latest.version === current.version && latest.cursor !== current.cursor) continue;
          }
          throw error;
        }
        checkSession();
        try {
          if ((await store.activate(attempt)) === 'activated') return;
        } catch (error) {
          // The switch may have succeeded even though its response was lost.
          if ((await store.read(datasetId)).version === attempt.id) return;
          throw error;
        }
        await store.abandon(attempt);
      }
      throw new Error(
        'New submissions kept arriving. The original space is still live. Retry between matches.'
      );
    },
  };
}
