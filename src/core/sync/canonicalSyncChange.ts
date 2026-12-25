import type { CanonicalSyncChange, CanonicalSyncDocument } from './types';

export function createCanonicalSyncChange<TPayload>(
  datasetId: string,
  cursor: number,
  document: CanonicalSyncDocument<TPayload>,
  changedAt: number
): CanonicalSyncChange<TPayload> {
  return {
    datasetId,
    cursor,
    documentId: document.documentId,
    documentType: document.documentType,
    revision: document.revision,
    changedAt,
    operation: document.tombstone ? 'tombstone' : 'upsert',
    document,
  };
}
