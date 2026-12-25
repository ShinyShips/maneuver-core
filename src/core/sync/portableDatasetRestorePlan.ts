import { createCanonicalDocumentKey } from './canonicalDocumentIdentity';
import { assertPortableDatasetSnapshotIdentity } from './portableDatasetSnapshot';
import type {
  CanonicalSyncChange,
  CanonicalSyncDocument,
  DatasetActorIdentity,
  PortableDatasetSnapshot,
  RestoreDatasetEventRecord,
} from './types';

interface PortableDatasetRestorePlan {
  restoredDocuments: CanonicalSyncDocument[];
  changes: CanonicalSyncChange[];
  cursor: number;
  event: RestoreDatasetEventRecord;
}

export function stableJsonStringify(value: unknown): string {
  const normalize = (child: unknown): unknown => {
    if (Array.isArray(child)) return child.map(normalize);
    if (typeof child !== 'object' || child === null) return child;
    return Object.fromEntries(
      Object.entries(child as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, normalize(nested)])
    );
  };
  return JSON.stringify(normalize(value));
}

export function createPortableDatasetRestorePlan(
  input: DatasetActorIdentity & {
    datasetId: string;
    snapshot: PortableDatasetSnapshot;
    currentDocuments: CanonicalSyncDocument[];
    currentCursor: number;
    occurredAt: number;
    eventId: string;
    reason?: string;
  }
): PortableDatasetRestorePlan {
  assertPortableDatasetSnapshotIdentity(input.snapshot, input.datasetId);
  const currentDocuments = new Map(
    input.currentDocuments.map(document => [
      createCanonicalDocumentKey(document.documentType, document.documentId),
      document,
    ])
  );
  const desiredDocuments = new Map(
    input.snapshot.documents.map(document => [
      createCanonicalDocumentKey(document.documentType, document.documentId),
      document,
    ])
  );
  const documentKeys = [
    ...new Set([...currentDocuments.keys(), ...desiredDocuments.keys()]),
  ].sort();
  const restoredDocuments: CanonicalSyncDocument[] = [];
  const changes: CanonicalSyncChange[] = [];
  let cursor = input.currentCursor;

  for (const documentKey of documentKeys) {
    const current = currentDocuments.get(documentKey);
    const desired = desiredDocuments.get(documentKey);
    const source = desired ?? current;
    if (!source) {
      continue;
    }
    const document: CanonicalSyncDocument = {
      ...structuredClone(source),
      datasetId: input.datasetId,
      revision: (current?.revision ?? 0) + 1,
      updatedAt: input.occurredAt,
      updatedByDeviceId: input.actorDeviceId,
      tombstone: desired?.tombstone ?? true,
      payload: !desired || desired.tombstone ? null : structuredClone(desired.payload),
    };
    cursor += 1;
    restoredDocuments.push(document);
    changes.push({
      datasetId: input.datasetId,
      cursor,
      documentId: document.documentId,
      documentType: document.documentType,
      revision: document.revision,
      changedAt: input.occurredAt,
      operation: document.tombstone ? 'tombstone' : 'upsert',
      authoritativeReplacement: { kind: 'restore', sourceId: input.eventId },
      document,
    });
  }

  return {
    restoredDocuments,
    changes,
    cursor,
    event: {
      datasetId: input.datasetId,
      eventId: input.eventId,
      eventType: 'restore',
      actorDeviceId: input.actorDeviceId,
      actorDisplayName: input.actorDisplayName,
      occurredAt: input.occurredAt,
      snapshotId: input.snapshot.snapshotId,
      snapshotLabel: input.snapshot.snapshotLabel,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
    },
  };
}
