import { createCanonicalDocumentKey } from './canonicalDocumentIdentity';
import { assertCanonicalDocumentPayload } from './canonicalDocumentValidation';
import type {
  CanonicalSyncDocument,
  PortableDatasetSnapshot,
  TeamDataset,
} from './types';

const CANONICAL_DOCUMENT_TYPES = new Set([
  'match-scouting-entry',
  'pit-scouting-entry',
  'scout-profile',
]);

export const MAX_PORTABLE_DATASET_SNAPSHOT_BYTES = 50 * 1024 * 1024;

const SNAPSHOT_TOO_LARGE_MESSAGE = 'Portable dataset snapshots must be 50 MiB or smaller.';

export function decodePortableDatasetSnapshot(value: unknown): PortableDatasetSnapshot {
  if (!isPortableDatasetSnapshotShape(value)) {
    throw new Error('Portable dataset snapshot does not match the Maneuver snapshot contract.');
  }

  assertPortableDatasetSnapshotSize(value);

  const documentKeys = new Set<string>();
  for (const document of value.documents) {
    assertCanonicalDocumentPayload(document);
    if (document.datasetId !== value.dataset.datasetId) {
      throw new Error('Portable dataset snapshot contains a document for another Team dataset.');
    }
    const key = createCanonicalDocumentKey(document.documentType, document.documentId);
    if (documentKeys.has(key)) {
      throw new Error(`Portable dataset snapshot contains duplicate canonical document ${key}.`);
    }
    documentKeys.add(key);
  }

  return structuredClone(value);
}

export function getPortableDatasetSnapshotJsonByteLength(
  snapshot: PortableDatasetSnapshot
): number {
  return utf8ByteLength(stringifyPortableDatasetSnapshot(snapshot));
}

export function assertPortableDatasetSnapshotSize(snapshot: PortableDatasetSnapshot): void {
  assertPortableDatasetSnapshotByteLength(getPortableDatasetSnapshotJsonByteLength(snapshot));
}

export function assertPortableDatasetSnapshotJsonSize(json: string): void {
  assertPortableDatasetSnapshotByteLength(utf8ByteLength(json));
}

export function assertPortableDatasetSnapshotByteLength(byteLength: number): void {
  if (
    !Number.isSafeInteger(byteLength) ||
    byteLength < 0 ||
    byteLength > MAX_PORTABLE_DATASET_SNAPSHOT_BYTES
  ) {
    throw new Error(SNAPSHOT_TOO_LARGE_MESSAGE);
  }
}

export function assertPortableDatasetSnapshotIdentity(
  snapshot: PortableDatasetSnapshot,
  datasetId: string,
  snapshotId?: string
): void {
  const decoded = decodePortableDatasetSnapshot(snapshot);
  if (decoded.dataset.datasetId !== datasetId) {
    throw new Error('Portable dataset snapshot does not match the target Team dataset.');
  }
  if (snapshotId !== undefined && decoded.snapshotId !== snapshotId) {
    throw new Error(`Portable dataset snapshot identity does not match ${snapshotId}.`);
  }
}

function isPortableDatasetSnapshotShape(value: unknown): value is PortableDatasetSnapshot {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, [
      'protocolVersion',
      'snapshotId',
      'snapshotLabel',
      'createdAt',
      'createdBy',
      'dataset',
      'cursor',
      'documents',
    ]) &&
    value.protocolVersion === 1 &&
    isNonEmptyString(value.snapshotId) &&
    isNonEmptyString(value.snapshotLabel) &&
    isNonNegativeFiniteNumber(value.createdAt) &&
    isRecord(value.createdBy) &&
    hasOnlyKeys(value.createdBy, ['actorDeviceId', 'actorDisplayName']) &&
    isNonEmptyString(value.createdBy.actorDeviceId) &&
    isNonEmptyString(value.createdBy.actorDisplayName) &&
    isTeamDataset(value.dataset) &&
    isNonNegativeSafeInteger(value.cursor) &&
    Array.isArray(value.documents) &&
    value.documents.every(isCanonicalSyncDocument)
  );
}

function isTeamDataset(value: unknown): value is TeamDataset {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, [
      'datasetId',
      'displayName',
      'teamNumber',
      'season',
      'createdAt',
      'createdByDeviceId',
    ]) &&
    isNonEmptyString(value.datasetId) &&
    isNonEmptyString(value.displayName) &&
    isNonNegativeFiniteNumber(value.createdAt) &&
    isNonEmptyString(value.createdByDeviceId) &&
    (value.teamNumber === undefined || isFiniteNumber(value.teamNumber)) &&
    (value.season === undefined || isFiniteNumber(value.season))
  );
}

function isCanonicalSyncDocument(value: unknown): value is CanonicalSyncDocument {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, [
      'documentId',
      'documentType',
      'datasetId',
      'scopeKey',
      'revision',
      'updatedAt',
      'updatedByDeviceId',
      'tombstone',
      'payload',
    ]) &&
    isNonEmptyString(value.documentId) &&
    typeof value.documentType === 'string' &&
    CANONICAL_DOCUMENT_TYPES.has(value.documentType) &&
    isNonEmptyString(value.datasetId) &&
    (value.scopeKey === undefined || typeof value.scopeKey === 'string') &&
    typeof value.revision === 'number' &&
    Number.isSafeInteger(value.revision) &&
    value.revision >= 1 &&
    isNonNegativeFiniteNumber(value.updatedAt) &&
    isNonEmptyString(value.updatedByDeviceId) &&
    typeof value.tombstone === 'boolean' &&
    'payload' in value &&
    isJsonValue(value.payload)
  );
}

function stringifyPortableDatasetSnapshot(snapshot: PortableDatasetSnapshot): string {
  let json: string | undefined;
  try {
    json = JSON.stringify(snapshot);
  } catch {
    throw new Error('Portable dataset snapshot must contain JSON-compatible data.');
  }
  if (json === undefined) {
    throw new Error('Portable dataset snapshot must contain JSON-compatible data.');
  }
  return json;
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function hasOnlyKeys(value: Record<string, unknown>, allowedKeys: readonly string[]): boolean {
  const allowed = new Set(allowedKeys);
  return Object.keys(value).every(key => allowed.has(key));
}

function isJsonValue(value: unknown, ancestors = new Set<object>()): boolean {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  ) {
    return true;
  }
  if (typeof value !== 'object') {
    return false;
  }
  if (ancestors.has(value)) {
    return false;
  }
  if (
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) !== Object.prototype &&
    Object.getPrototypeOf(value) !== null
  ) {
    return false;
  }

  ancestors.add(value);
  const valid = Array.isArray(value)
    ? value.every(item => isJsonValue(item, ancestors))
    : Object.values(value as Record<string, unknown>).every(item => isJsonValue(item, ancestors));
  ancestors.delete(value);
  return valid;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}
