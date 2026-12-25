import {
  assertPortableDatasetSnapshotJsonSize,
  decodePortableDatasetSnapshot,
} from './portableDatasetSnapshot';
import type { CanonicalSyncDocument, PortableDatasetSnapshot, TeamDataset } from './types';

export interface BackupCapture {
  source: string;
  dataset: TeamDataset;
  cutoff: number;
  version: string | null;
  documents: CanonicalSyncDocument[];
  cursor: number;
}

function summarize(documents: CanonicalSyncDocument[]) {
  const counts = { matches: 0, pits: 0, profiles: 0, deleted: 0 };
  const events = new Set<string>();
  for (const row of documents) {
    if (
      row.documentId.includes('/') ||
      row.updatedByDeviceId.length > 128 ||
      row.revision >= Number.MAX_SAFE_INTEGER
    )
      throw new Error('Backup contains an invalid record identity or revision.');
    if (row.tombstone) {
      counts.deleted++;
      continue;
    }
    if (row.documentType === 'scout-profile') counts.profiles++;
    else if (row.documentType === 'match-scouting-entry') counts.matches++;
    else counts.pits++;
    if (row.scopeKey) events.add(row.scopeKey);
  }
  return { counts, events: [...events].sort() };
}

export interface BrowserBackup extends ReturnType<typeof summarize> {
  formatVersion: 1;
  source: string;
  snapshot: PortableDatasetSnapshot;
}

export function makeBackup({
  source,
  dataset,
  cutoff,
  cursor,
  documents,
}: BackupCapture): BrowserBackup {
  const { datasetId, displayName, createdAt, createdByDeviceId, teamNumber, season } = dataset;
  const snapshot = decodePortableDatasetSnapshot({
    protocolVersion: 1,
    snapshotId: crypto.randomUUID(),
    snapshotLabel: new Date(cutoff).toISOString(),
    createdAt: cutoff,
    createdBy: { actorDeviceId: 'browser', actorDisplayName: 'Browser backup' },
    dataset: {
      datasetId,
      displayName,
      createdAt,
      createdByDeviceId,
      ...(teamNumber === undefined ? {} : { teamNumber }),
      ...(season === undefined ? {} : { season }),
    },
    cursor,
    documents,
  });
  return { formatVersion: 1, source, snapshot, ...summarize(snapshot.documents) };
}

export function parseBackup(json: string): BrowserBackup {
  assertPortableDatasetSnapshotJsonSize(json);
  let raw;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('Choose a valid Maneuver JSON backup.');
  }
  if (raw?.formatVersion !== 1)
    throw new Error('Unsupported backup version. Choose a version 1 browser backup.');
  if (
    typeof raw.source !== 'string' ||
    !raw.source.trim() ||
    Object.keys(raw).some(
      k => !['formatVersion', 'source', 'snapshot', 'events', 'counts'].includes(k)
    )
  )
    throw new Error('Invalid backup header.');
  const snapshot = decodePortableDatasetSnapshot(raw.snapshot);
  const { dataset, createdAt } = snapshot;
  if (
    !Number.isSafeInteger(createdAt) ||
    createdAt > 8640000000000000 ||
    dataset.datasetId.includes('/') ||
    [dataset.teamNumber, dataset.season].some(
      n => n !== undefined && (!Number.isSafeInteger(n) || n <= 0)
    )
  )
    throw new Error('Invalid backup date or team details.');
  const { counts, events } = summarize(snapshot.documents);
  if (
    JSON.stringify(raw.events) !== JSON.stringify(events) ||
    !raw.counts ||
    Object.keys(raw.counts).length !== 4 ||
    Object.entries(counts).some(([key, count]) => raw.counts[key] !== count)
  )
    throw new Error('Record counts or events do not match the backup contents.');
  return { formatVersion: 1, source: raw.source, snapshot, counts, events };
}

export function serializeBackup(backup: BrowserBackup) {
  const text = JSON.stringify(backup);
  parseBackup(text);
  return text;
}

export function backupFilename({ snapshot }: BrowserBackup, safety = false) {
  const date = new Date(snapshot.createdAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    [
      'maneuver',
      safety ? 'safety-backup' : 'backup',
      snapshot.dataset.teamNumber,
      date.getFullYear(),
      pad(date.getMonth() + 1),
      pad(date.getDate()),
      pad(date.getHours()) + pad(date.getMinutes()),
    ]
      .filter(value => value !== undefined)
      .join('-') + '.json'
  );
}

export function downloadBackup(backup: BrowserBackup, safety = false) {
  const url = URL.createObjectURL(
    new Blob([serializeBackup(backup)], { type: 'application/json' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = backupFilename(backup, safety);
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}

export function backupMessage(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error) {
    if (error.code === 'resource-exhausted')
      return 'The database quota is exhausted. Keep scouting offline and retry later.';
    if (error.code === 'permission-denied')
      return 'Access denied. Check your team permissions and database rules.';
  }
  return error instanceof Error ? error.message : 'Check your connection and retry.';
}
