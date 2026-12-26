import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import type { CanonicalSyncDocument, PushDocumentsInput } from './types';
import { isCanonicalDocumentPayloadValid } from './canonicalDocumentValidation';
import { stableJsonStringify } from './portableDatasetRestorePlan';
import { shouldApplyRemoteScoutingEntry } from './scoutingEntryDocuments';
import {
  mergePitReportPayloads,
  pitReportPayloadsEqual,
  type PitReportPayload,
} from './pitReportDocuments';
import { reconcileScoutProfile, type ScoutProfileSyncPayload } from './scoutProfileDocuments';

export type CanonicalSyncDocumentCandidate<TPayload = unknown> = Omit<
  CanonicalSyncDocument<TPayload>,
  'datasetId' | 'revision' | 'updatedAt' | 'updatedByDeviceId'
>;

export type CanonicalDocumentReconciliation<TPayload = unknown> =
  | {
      status: 'commit';
      documentCandidate: CanonicalSyncDocumentCandidate<TPayload>;
    }
  | {
      status: 'no-op';
    }
  | {
      status: 'manual-conflict';
      reason: string;
      conflictKey: string;
    };

export class CanonicalDocumentManualConflictError extends Error {
  readonly conflictKey: string;

  constructor(conflictKey: string, message: string) {
    super(message);
    this.name = 'CanonicalDocumentManualConflictError';
    this.conflictKey = conflictKey;
  }
}

// Decides ordinary uploads, which can't replace a deletion unless it was scouted again.
// Approved rejoin reviews call the merge function below directly.
export function reconcileCanonicalDocumentCandidate<TPayload>(
  existing: CanonicalSyncDocument<TPayload> | undefined,
  {
    rescoutAfterRevision,
    basedOnRevision,
    ...candidate
  }: PushDocumentsInput<TPayload>['documents'][number],
  deviceId?: string
) {
  if (existing?.tombstone) {
    if (
      candidate.documentType === 'scout-profile' ||
      candidate.scopeKey !== existing.scopeKey ||
      !Number.isSafeInteger(rescoutAfterRevision) ||
      rescoutAfterRevision !== existing.revision
    )
      return { status: 'blocked-by-cleanup', document: existing } as const;
  } else if (existing && rescoutAfterRevision !== undefined) {
    // A lost response or a second scout racing to replace the same deletion.
    if (stableJsonStringify(existing.payload) === stableJsonStringify(candidate.payload))
      return { status: 'duplicate', document: existing } as const;
    // This device's rescout was accepted, but it edited the report again before
    // seeing the response. Restores are written by the owner, never by a scout.
    const ownRescout =
      deviceId !== undefined &&
      existing.updatedByDeviceId === deviceId &&
      existing.revision > rescoutAfterRevision;
    if (!ownRescout) return { status: 'blocked-by-cleanup', document: existing } as const;
  }
  if (
    candidate.documentType === 'pit-scouting-entry' &&
    existing &&
    !existing.tombstone &&
    existing.revision === basedOnRevision
  ) {
    return { status: 'commit', documentCandidate: candidate } as const;
  }
  return mergeCanonicalDocumentCandidate(existing, candidate);
}

/** Merges two versions. The caller must first check that the upload is allowed to replace the record. */
export function mergeCanonicalDocumentCandidate<TPayload = unknown>(
  existingDocument: CanonicalSyncDocument<TPayload> | undefined,
  documentCandidate: CanonicalSyncDocumentCandidate<TPayload>
): CanonicalDocumentReconciliation<TPayload> {
  if (!existingDocument || existingDocument.tombstone || documentCandidate.tombstone) {
    return {
      status: 'commit',
      documentCandidate,
    };
  }

  if (
    existingDocument.documentType === 'match-scouting-entry' &&
    documentCandidate.documentType === 'match-scouting-entry'
  ) {
    return shouldApplyRemoteScoutingEntry(
      existingDocument.payload as ScoutingEntryBase<Record<string, unknown>>,
      documentCandidate.payload as ScoutingEntryBase<Record<string, unknown>>
    )
      ? {
          status: 'commit',
          documentCandidate,
        }
      : {
          status: 'no-op',
        };
  }

  if (
    existingDocument.documentType === 'scout-profile' &&
    documentCandidate.documentType === 'scout-profile'
  ) {
    // Nothing can be merged from a broken profile. A valid copy repairs it for everyone.
    if (!isCanonicalDocumentPayloadValid(existingDocument)) {
      return { status: 'commit', documentCandidate };
    }

    const reconciliation = reconcileScoutProfile(
      existingDocument.payload as ScoutProfileSyncPayload,
      documentCandidate.payload as ScoutProfileSyncPayload
    );

    if (reconciliation.status === 'manual-conflict') {
      return {
        status: 'manual-conflict',
        reason: reconciliation.conflict.message,
        conflictKey: reconciliation.conflict.key,
      };
    }

    if (reconciliation.status === 'no-op') {
      return {
        status: 'no-op',
      };
    }

    return {
      status: 'commit',
      documentCandidate: {
        ...documentCandidate,
        payload: reconciliation.payload as TPayload,
      },
    };
  }

  if (
    existingDocument.documentType === 'pit-scouting-entry' &&
    documentCandidate.documentType === 'pit-scouting-entry' &&
    isCanonicalDocumentPayloadValid(existingDocument)
  ) {
    const existing = existingDocument.payload as PitReportPayload;
    const payload = mergePitReportPayloads(
      existing,
      documentCandidate.payload as PitReportPayload
    );
    return pitReportPayloadsEqual(existing, payload)
      ? { status: 'no-op' }
      : {
          status: 'commit',
          documentCandidate: { ...documentCandidate, payload: payload as TPayload },
        };
  }

  return {
    status: 'commit',
    documentCandidate,
  };
}

export function shouldCommitCanonicalDocumentCandidate<TPayload = unknown>(
  existingDocument: CanonicalSyncDocument<TPayload> | undefined,
  documentCandidate: PushDocumentsInput<TPayload>['documents'][number]
): boolean {
  return (
    reconcileCanonicalDocumentCandidate(existingDocument, documentCandidate).status === 'commit'
  );
}
