import { link, mkdir, open, readFile, readdir, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  assertPortableDatasetSnapshotByteLength,
  assertPortableDatasetSnapshotIdentity,
  decodePortableDatasetSnapshotSummary,
  parsePortableDatasetSnapshotJson,
  serializePortableDatasetSnapshotJson,
  summarizePortableDatasetSnapshot,
} from '../portableDatasetSnapshot';
import type { BackupDatasetEventRecord, PortableDatasetSnapshotSummary } from '../types';
import type {
  ServerLocalSnapshotArchivePublication,
  ServerLocalSnapshotArchiveReceipt,
  ServerLocalSnapshotStore,
} from './serverLocalSnapshotStore';

const ARCHIVE_RECEIPT_VERSION = 2;
const MAX_ARCHIVE_RECEIPT_BYTES = 1024 * 1024;

interface FileSnapshotArchiveRecord {
  archiveReceiptVersion: 2;
  state: 'pending' | 'complete';
  datasetId: string;
  snapshotId: string;
  eventId: string;
  snapshotSha256: string;
  summary: PortableDatasetSnapshotSummary;
  event: BackupDatasetEventRecord;
}

export function createFileServerLocalSnapshotStore(
  rootDirectory: string
): ServerLocalSnapshotStore {
  return {
    async stage(publication) {
      assertArchivePublication(publication);
      const directory = datasetDirectory(rootDirectory, publication.snapshot.dataset.datasetId);
      await mkdir(directory, { recursive: true });
      const receipt = toArchiveReceipt(publication);
      const snapshotPath = snapshotFilePath(directory, receipt.snapshotId);
      const archivePath = archiveFilePath(directory, receipt.snapshotId);
      const snapshotJson = serializePortableDatasetSnapshotJson(publication.snapshot);

      try {
        const existing = await readArchiveRecord(archivePath);
        const existingSnapshot = await readArchivedSnapshot(existing, snapshotPath);
        if (
          !archiveRecordMatchesPublication(existing, publication) ||
          serializePortableDatasetSnapshotJson(existingSnapshot) !== snapshotJson
        ) {
          throw new Error(`Portable snapshot archive identity collision: ${receipt.snapshotId}.`);
        }
        return receipt;
      } catch (error) {
        if (!isMissingFileError(error)) throw error;
      }

      const createdSnapshot = await writeAtomic(snapshotPath, snapshotJson, true);
      if (!createdSnapshot && (await readFile(snapshotPath, 'utf8')) !== snapshotJson) {
        throw new Error(`Portable snapshot archive identity collision: ${receipt.snapshotId}.`);
      }
      const createdArchive = await writeAtomic(
        archivePath,
        JSON.stringify(createArchiveRecord(publication, 'pending')),
        true
      );
      if (!createdArchive) {
        const existing = await readArchiveRecord(archivePath);
        await readArchivedSnapshot(existing, snapshotPath);
        if (!archiveRecordMatchesPublication(existing, publication)) {
          throw new Error(`Portable snapshot archive identity collision: ${receipt.snapshotId}.`);
        }
      }
      return receipt;
    },

    async complete(receipt) {
      assertArchiveReceipt(receipt);
      const directory = datasetDirectory(rootDirectory, receipt.datasetId);
      const archivePath = archiveFilePath(directory, receipt.snapshotId);
      const existing = await readArchiveRecord(archivePath);
      if (!archiveRecordMatchesReceipt(existing, receipt)) {
        throw new Error(`Portable snapshot archive receipt mismatch: ${receipt.snapshotId}.`);
      }
      await readArchivedSnapshot(existing, snapshotFilePath(directory, receipt.snapshotId));
      if (existing.state === 'complete') return;
      await writeAtomic(archivePath, JSON.stringify({ ...existing, state: 'complete' }));
    },

    async listPending(datasetId) {
      const records = await listValidArchiveRecords(rootDirectory, datasetId);
      const publications = await Promise.allSettled(
        records
          .filter(record => record.state === 'pending')
          .map(async record => {
            const snapshot = await readArchivedSnapshot(
              record,
              snapshotFilePath(datasetDirectory(rootDirectory, datasetId), record.snapshotId)
            );
            const publication = { snapshot, event: structuredClone(record.event) };
            assertArchivePublication(publication);
            if (!archiveRecordMatchesPublication(record, publication)) {
              throw new Error(`Portable snapshot pending archive mismatch: ${record.snapshotId}.`);
            }
            return publication;
          })
      );
      return publications.flatMap(result => (result.status === 'fulfilled' ? [result.value] : []));
    },

    async list(datasetId) {
      const records = await listValidArchiveRecords(rootDirectory, datasetId);
      return records
        .filter(record => record.state === 'complete')
        .map(record => structuredClone(record.summary));
    },

    async get(datasetId, snapshotId) {
      const directory = datasetDirectory(rootDirectory, datasetId);
      try {
        const archive = await readArchiveRecord(archiveFilePath(directory, snapshotId));
        if (
          archive.state !== 'complete' ||
          archive.datasetId !== datasetId ||
          archive.snapshotId !== snapshotId
        ) {
          return undefined;
        }
        const snapshot = await readArchivedSnapshot(
          archive,
          snapshotFilePath(directory, snapshotId)
        );
        assertPortableDatasetSnapshotIdentity(snapshot, datasetId, snapshotId);
        return snapshot;
      } catch (error) {
        if (isMissingFileError(error)) return undefined;
        throw error;
      }
    },
  };
}

async function listValidArchiveRecords(
  rootDirectory: string,
  datasetId: string
): Promise<FileSnapshotArchiveRecord[]> {
  const directory = datasetDirectory(rootDirectory, datasetId);
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isMissingFileError(error)) return [];
    throw error;
  }

  const records: FileSnapshotArchiveRecord[] = [];
  // Verify one body at a time: listing many 50 MiB recovery points must not load
  // the entire archive into memory just to return their small summaries.
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.archive.json')) continue;
    try {
      const archive = await readArchiveRecord(path.join(directory, entry.name));
      if (archive.datasetId !== datasetId || entry.name !== archiveFileName(archive.snapshotId)) {
        continue;
      }
      await readArchivedSnapshot(archive, snapshotFilePath(directory, archive.snapshotId));
      records.push(archive);
    } catch {
      // A damaged archive remains on disk for inspection without hiding valid ones.
    }
  }
  return records;
}

function createArchiveRecord(
  publication: ServerLocalSnapshotArchivePublication,
  state: FileSnapshotArchiveRecord['state']
): FileSnapshotArchiveRecord {
  return {
    archiveReceiptVersion: ARCHIVE_RECEIPT_VERSION,
    state,
    datasetId: publication.snapshot.dataset.datasetId,
    snapshotId: publication.snapshot.snapshotId,
    eventId: publication.event.eventId,
    snapshotSha256: snapshotDigest(serializePortableDatasetSnapshotJson(publication.snapshot)),
    summary: summarizePortableDatasetSnapshot(publication.snapshot),
    event: structuredClone(publication.event),
  };
}

function toArchiveReceipt(
  publication: ServerLocalSnapshotArchivePublication
): ServerLocalSnapshotArchiveReceipt {
  return {
    datasetId: publication.snapshot.dataset.datasetId,
    snapshotId: publication.snapshot.snapshotId,
    eventId: publication.event.eventId,
  };
}

function assertArchivePublication(publication: ServerLocalSnapshotArchivePublication): void {
  const { snapshot, event } = publication;
  assertPortableDatasetSnapshotIdentity(snapshot, snapshot.dataset.datasetId, snapshot.snapshotId);
  if (
    event.eventType !== 'backup' ||
    event.datasetId !== snapshot.dataset.datasetId ||
    event.snapshotId !== snapshot.snapshotId ||
    event.snapshotLabel !== snapshot.snapshotLabel ||
    event.actorDeviceId !== snapshot.createdBy.actorDeviceId ||
    event.actorDisplayName !== snapshot.createdBy.actorDisplayName ||
    event.occurredAt !== snapshot.createdAt
  ) {
    throw new Error('Portable snapshot archive event does not match its snapshot.');
  }
}

function assertArchiveReceipt(receipt: ServerLocalSnapshotArchiveReceipt): void {
  if (
    !isNonEmptyString(receipt.datasetId) ||
    !isNonEmptyString(receipt.snapshotId) ||
    !isNonEmptyString(receipt.eventId)
  ) {
    throw new Error('Portable snapshot archive receipt is invalid.');
  }
}

async function readArchiveRecord(archivePath: string): Promise<FileSnapshotArchiveRecord> {
  const file = await stat(archivePath);
  if (file.size < 1 || file.size > MAX_ARCHIVE_RECEIPT_BYTES) {
    throw new Error('Portable snapshot archive receipt size is invalid.');
  }
  let value: unknown;
  try {
    value = JSON.parse(await readFile(archivePath, 'utf8'));
  } catch {
    throw new Error('Portable snapshot archive receipt is not valid JSON.');
  }
  if (!isArchiveRecord(value)) {
    throw new Error('Portable snapshot archive receipt is invalid.');
  }
  return value;
}

function isArchiveRecord(value: unknown): value is FileSnapshotArchiveRecord {
  if (!isRecord(value)) return false;
  const allowedKeys = new Set([
    'archiveReceiptVersion',
    'state',
    'datasetId',
    'snapshotId',
    'eventId',
    'snapshotSha256',
    'summary',
    'event',
  ]);
  if (Object.keys(value).some(key => !allowedKeys.has(key))) return false;
  if (
    value.archiveReceiptVersion !== ARCHIVE_RECEIPT_VERSION ||
    (value.state !== 'pending' && value.state !== 'complete') ||
    !isNonEmptyString(value.datasetId) ||
    !isNonEmptyString(value.snapshotId) ||
    !isNonEmptyString(value.eventId) ||
    typeof value.snapshotSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.snapshotSha256) ||
    !isBackupEvent(value.event)
  ) {
    return false;
  }
  let summary: PortableDatasetSnapshotSummary;
  try {
    summary = decodePortableDatasetSnapshotSummary(value.summary);
  } catch {
    return false;
  }
  return (
    summary.datasetId === value.datasetId &&
    summary.snapshotId === value.snapshotId &&
    value.event.datasetId === value.datasetId &&
    value.event.snapshotId === value.snapshotId &&
    value.event.eventId === value.eventId &&
    value.event.snapshotLabel === summary.snapshotLabel &&
    value.event.occurredAt === summary.createdAt &&
    value.event.actorDeviceId === summary.createdBy.actorDeviceId &&
    value.event.actorDisplayName === summary.createdBy.actorDisplayName
  );
}

function isBackupEvent(value: unknown): value is BackupDatasetEventRecord {
  return (
    isRecord(value) &&
    Object.keys(value).every(key =>
      [
        'datasetId',
        'eventId',
        'eventType',
        'actorDeviceId',
        'actorDisplayName',
        'occurredAt',
        'snapshotId',
        'snapshotLabel',
      ].includes(key)
    ) &&
    value.eventType === 'backup' &&
    isNonEmptyString(value.datasetId) &&
    isNonEmptyString(value.eventId) &&
    isNonEmptyString(value.actorDeviceId) &&
    isNonEmptyString(value.actorDisplayName) &&
    typeof value.occurredAt === 'number' &&
    Number.isFinite(value.occurredAt) &&
    value.occurredAt >= 0 &&
    isNonEmptyString(value.snapshotId) &&
    isNonEmptyString(value.snapshotLabel)
  );
}

function archiveRecordMatchesPublication(
  archive: FileSnapshotArchiveRecord,
  publication: ServerLocalSnapshotArchivePublication
): boolean {
  return (
    JSON.stringify(archive.summary) ===
      JSON.stringify(summarizePortableDatasetSnapshot(publication.snapshot)) &&
    JSON.stringify(archive.event) === JSON.stringify(publication.event)
  );
}

function archiveRecordMatchesReceipt(
  archive: FileSnapshotArchiveRecord,
  receipt: ServerLocalSnapshotArchiveReceipt
): boolean {
  return (
    archive.datasetId === receipt.datasetId &&
    archive.snapshotId === receipt.snapshotId &&
    archive.eventId === receipt.eventId
  );
}

async function readArchivedSnapshot(archive: FileSnapshotArchiveRecord, snapshotPath: string) {
  const file = await stat(snapshotPath);
  assertPortableDatasetSnapshotByteLength(file.size);
  const json = await readFile(snapshotPath, 'utf8');
  assertPortableDatasetSnapshotByteLength(Buffer.byteLength(json, 'utf8'));
  if (snapshotDigest(json) !== archive.snapshotSha256) {
    throw new Error(`Portable snapshot archive content mismatch: ${archive.snapshotId}.`);
  }
  const snapshot = parsePortableDatasetSnapshotJson(json);
  assertPortableDatasetSnapshotIdentity(snapshot, archive.datasetId, archive.snapshotId);
  const publication = { snapshot, event: archive.event };
  assertArchivePublication(publication);
  if (!archiveRecordMatchesPublication(archive, publication)) {
    throw new Error(`Portable snapshot archive summary mismatch: ${archive.snapshotId}.`);
  }
  return snapshot;
}

function snapshotDigest(json: string): string {
  return createHash('sha256').update(json, 'utf8').digest('hex');
}

async function writeAtomic(
  destination: string,
  contents: string,
  createOnly = false
): Promise<boolean> {
  const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
  const file = await open(temporary, 'wx');
  try {
    await file.writeFile(contents, 'utf8');
    await file.sync();
  } finally {
    await file.close();
  }
  try {
    // Publishing a new archive must never replace a concurrently staged identity.
    // A hard link exposes only the fully written body and fails if already present.
    if (createOnly) await link(temporary, destination);
    else await rename(temporary, destination);
    return true;
  } catch (error) {
    if (
      createOnly &&
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'EEXIST'
    )
      return false;
    throw error;
  } finally {
    await unlink(temporary).catch(error => {
      if (!isMissingFileError(error)) throw error;
    });
  }
}

function datasetDirectory(rootDirectory: string, datasetId: string): string {
  return path.join(rootDirectory, toSafeSegment(datasetId));
}

function snapshotFilePath(directory: string, snapshotId: string): string {
  return path.join(directory, snapshotFileName(snapshotId));
}

function archiveFilePath(directory: string, snapshotId: string): string {
  return path.join(directory, archiveFileName(snapshotId));
}

function snapshotFileName(snapshotId: string): string {
  return `${toSafeSegment(snapshotId)}.snapshot.json`;
}

function archiveFileName(snapshotId: string): string {
  return `${toSafeSegment(snapshotId)}.archive.json`;
}

function toSafeSegment(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function isMissingFileError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
