import { z } from 'zod';
import { decodePortableDatasetSnapshot } from './portableDatasetSnapshot';
import type { RecoveryAgentFailure } from './recoveryAgentProtocol';
import type {
  CleanupCanonicalDocumentsResult,
  DatasetHealth,
  GlobalRejoinResetResult,
  PortableDatasetSnapshot,
  PortableDatasetSnapshotSummary,
  RejoinRecoveryBatch,
  RejoinRecoveryPreview,
  RevokeJoinedDeviceResult,
  ServerLocalRestoreResult,
} from './types';

const identifier = z.string().min(1).max(1_000);
const displayString = z.string().min(1).max(2_000);
const optionalReason = z.string().max(2_000).optional();
const nonNegativeSafeInteger = z.number().int().nonnegative().refine(Number.isSafeInteger);
const positiveSafeInteger = z.number().int().positive().refine(Number.isSafeInteger);
const timestamp = z.number().finite().nonnegative();
const canonicalDocumentType = z.enum([
  'match-scouting-entry',
  'pit-scouting-entry',
  'scout-profile',
]);
const actorIdentity = {
  actorDeviceId: identifier,
  actorDisplayName: displayString,
};

const successEnvelopeSchema = z
  .object({
    ok: z.literal(true),
    data: z.unknown(),
  })
  .strict()
  .superRefine((value, context) => {
    if (!Object.prototype.hasOwnProperty.call(value, 'data')) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Missing response data.' });
    }
  });

const failureEnvelopeSchema = z
  .object({
    ok: z.literal(false),
    error: z
      .object({
        code: z.string().min(1).max(200),
        message: z.string().min(1).max(2_000),
      })
      .strict(),
  })
  .strict();

const canonicalDocumentSchema = z
  .object({
    documentId: identifier,
    documentType: canonicalDocumentType,
    datasetId: identifier,
    scopeKey: z.string().max(2_000).optional(),
    revision: positiveSafeInteger,
    updatedAt: timestamp,
    updatedByDeviceId: identifier,
    tombstone: z.boolean(),
    payload: z.unknown(),
  })
  .strict()
  .superRefine((value, context) => {
    if (!Object.prototype.hasOwnProperty.call(value, 'payload')) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Missing document payload.' });
    }
  });

const canonicalTargetSchema = z
  .object({
    documentType: canonicalDocumentType,
    documentId: identifier,
  })
  .strict();

const cleanupEventSchema = z
  .object({
    datasetId: identifier,
    eventId: identifier,
    eventType: z.literal('cleanup'),
    ...actorIdentity,
    occurredAt: timestamp,
    targets: z.array(canonicalTargetSchema).max(200),
    reason: optionalReason,
  })
  .strict();

const joinedDeviceSchema = z
  .object({
    datasetId: identifier,
    deviceId: identifier,
    displayName: displayString,
    joinedAt: timestamp,
    revokedAt: timestamp.optional(),
  })
  .strict();

const deviceRevocationEventSchema = z
  .object({
    datasetId: identifier,
    eventId: identifier,
    eventType: z.literal('device-revocation'),
    ...actorIdentity,
    occurredAt: timestamp,
    targetDeviceId: identifier,
    targetDeviceDisplayName: displayString,
  })
  .strict();

const joinCredentialSchema = z
  .object({
    datasetId: identifier,
    credentialId: identifier,
    credentialKind: z.literal('join'),
    secret: z.string().min(1).max(4_096),
    createdAt: timestamp,
    expiresAt: timestamp.optional(),
    revokedAt: timestamp.optional(),
  })
  .strict();

const globalResetEventSchema = z
  .object({
    datasetId: identifier,
    eventId: identifier,
    eventType: z.literal('global-rejoin-reset'),
    ...actorIdentity,
    occurredAt: timestamp,
    revokedDeviceCount: nonNegativeSafeInteger,
    revokedJoinCredentialCount: nonNegativeSafeInteger,
    replacementJoinCredentialId: identifier,
  })
  .strict();

const rejoinDocumentCandidateSchema = z
  .object({
    documentId: identifier,
    documentType: canonicalDocumentType,
    scopeKey: z.string().max(2_000).optional(),
    tombstone: z.boolean(),
    payload: z.unknown(),
  })
  .strict()
  .superRefine((value, context) => {
    if (!Object.prototype.hasOwnProperty.call(value, 'payload')) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Missing document payload.' });
    }
  });

const rejoinEntrySchema = z
  .object({
    entryId: identifier,
    status: z.enum(['pending', 'imported', 'held']),
    document: rejoinDocumentCandidateSchema,
  })
  .strict();

const rejoinBatchSchema = z
  .object({
    batchId: identifier,
    datasetId: identifier,
    revokedDeviceId: identifier,
    submittedByDeviceId: identifier,
    submittedAt: timestamp,
    status: z.enum(['pending', 'partially-reviewed', 'completed']),
    entries: z.array(rejoinEntrySchema).max(200),
  })
  .strict();

const rejoinPreviewSchema = z
  .object({
    batch: rejoinBatchSchema,
    entries: z
      .array(
        z
          .object({
            entry: rejoinEntrySchema,
            previewStatus: z.enum(['smart-merge', 'no-change', 'manual-conflict']),
            canonicalDocument: canonicalDocumentSchema.optional(),
            proposedDocument: rejoinDocumentCandidateSchema.optional(),
            conflictKey: z.string().max(2_000).optional(),
            conflictReason: z.string().max(2_000).optional(),
          })
          .strict()
      )
      .max(200),
  })
  .strict();

const snapshotSummarySchema = z
  .object({
    snapshotId: identifier,
    snapshotLabel: displayString,
    createdAt: timestamp,
    createdBy: z.object(actorIdentity).strict(),
    datasetId: identifier,
    datasetDisplayName: displayString,
    cursor: nonNegativeSafeInteger,
    documentCount: nonNegativeSafeInteger,
  })
  .strict();

const restoreEventSchema = z
  .object({
    datasetId: identifier,
    eventId: identifier,
    eventType: z.literal('restore'),
    ...actorIdentity,
    occurredAt: timestamp,
    snapshotId: identifier,
    snapshotLabel: displayString,
    reason: optionalReason,
  })
  .strict();

const queueHealthSchema = z
  .object({
    state: z.enum(['idle', 'healthy', 'offline', 'blocked', 'error']),
    pendingWrites: nonNegativeSafeInteger,
    lastSuccessfulSyncAt: timestamp.optional(),
    blockedReason: z.string().max(2_000).optional(),
  })
  .strict();

const datasetHealthSchema = z
  .object({
    datasetId: identifier,
    documentCount: nonNegativeSafeInteger,
    deviceCount: nonNegativeSafeInteger,
    currentCursor: nonNegativeSafeInteger,
    queueHealth: queueHealthSchema,
    checkedAt: timestamp,
  })
  .strict();

const cleanupResultSchema = z
  .object({
    cleanedDocuments: z.array(canonicalDocumentSchema).max(200),
    cursor: nonNegativeSafeInteger,
    event: cleanupEventSchema,
  })
  .strict();

const revocationResultSchema = z
  .object({
    device: joinedDeviceSchema,
    event: deviceRevocationEventSchema,
  })
  .strict();

const globalResetResultSchema = z
  .object({
    operation: z.literal('global-rejoin-reset'),
    revokedDeviceIds: z.array(identifier),
    revokedJoinCredentialIds: z.array(identifier),
    replacementJoinCredential: joinCredentialSchema,
    event: globalResetEventSchema,
  })
  .strict();

const healthCandidateSchema = z
  .object({
    protocolVersion: nonNegativeSafeInteger,
    status: z.literal('ready'),
    checkedAt: timestamp,
    deploymentFingerprint: z.string().min(16).max(512),
    maxPortableSnapshotBytes: positiveSafeInteger,
  })
  .strict();

export interface RecoveryAgentHealthCandidate {
  protocolVersion: number;
  status: 'ready';
  checkedAt: number;
  deploymentFingerprint: string;
  maxPortableSnapshotBytes: number;
}

export function decodeRecoveryAgentSuccessEnvelope(value: unknown): unknown {
  return successEnvelopeSchema.parse(value).data;
}

export function decodeRecoveryAgentFailureEnvelope(
  value: unknown
): RecoveryAgentFailure | undefined {
  const decoded = failureEnvelopeSchema.safeParse(value);
  return decoded.success ? decoded.data : undefined;
}

export function decodeRecoveryAgentHealth(value: unknown): RecoveryAgentHealthCandidate {
  return healthCandidateSchema.parse(value);
}

export function decodeDatasetHealth(value: unknown): DatasetHealth {
  return datasetHealthSchema.parse(value);
}

export function decodeCleanupCanonicalDocumentsResult(
  value: unknown
): CleanupCanonicalDocumentsResult {
  return cleanupResultSchema.parse(value) as CleanupCanonicalDocumentsResult;
}

export function decodeRevokeJoinedDeviceResult(value: unknown): RevokeJoinedDeviceResult {
  return revocationResultSchema.parse(value);
}

export function decodeGlobalRejoinResetResult(value: unknown): GlobalRejoinResetResult {
  return globalResetResultSchema.parse(value);
}

export function decodeRejoinRecoveryBatchList(value: unknown): RejoinRecoveryBatch[] {
  return z.array(rejoinBatchSchema).parse(value) as RejoinRecoveryBatch[];
}

export function decodeRejoinRecoveryBatch(value: unknown): RejoinRecoveryBatch {
  return rejoinBatchSchema.parse(value) as RejoinRecoveryBatch;
}

export function decodeRejoinRecoveryPreview<TPayload = unknown>(
  value: unknown
): RejoinRecoveryPreview<TPayload> {
  return rejoinPreviewSchema.parse(value) as RejoinRecoveryPreview<TPayload>;
}

export function decodePortableSnapshot(value: unknown): PortableDatasetSnapshot {
  return decodePortableDatasetSnapshot(value);
}

export function decodePortableSnapshotSummaryList(
  value: unknown
): PortableDatasetSnapshotSummary[] {
  return z.array(snapshotSummarySchema).parse(value);
}

export function decodeServerLocalRestoreResult(value: unknown): ServerLocalRestoreResult {
  if (!isRecord(value) || typeof value.status !== 'string') {
    throw new Error('Recovery restore response is invalid.');
  }
  if (value.status === 'confirmation-required') {
    return z
      .object({
        status: z.literal('confirmation-required'),
        requiredDatasetName: displayString,
      })
      .strict()
      .parse(value);
  }
  if (value.status === 'emergency-override-required') {
    return z
      .object({
        status: z.literal('emergency-override-required'),
        safetySnapshotError: z.string().min(1).max(2_000),
        emergencyOverrideToken: z.string().min(16).max(1_000),
        emergencyOverrideExpiresAt: timestamp,
      })
      .strict()
      .parse(value);
  }
  if (value.status === 'restored') {
    const base = z
      .object({
        status: z.literal('restored'),
        restoredDocuments: z.array(canonicalDocumentSchema),
        cursor: nonNegativeSafeInteger,
        event: restoreEventSchema,
        safetySnapshot: z.unknown().optional(),
      })
      .strict()
      .parse(value);
    return {
      ...base,
      ...(base.safetySnapshot === undefined
        ? {}
        : { safetySnapshot: decodePortableDatasetSnapshot(base.safetySnapshot) }),
    } as ServerLocalRestoreResult;
  }
  throw new Error('Recovery restore response is invalid.');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
