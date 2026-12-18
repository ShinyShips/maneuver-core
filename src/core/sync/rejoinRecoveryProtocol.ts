import { createCanonicalDocumentKey } from './canonicalDocumentIdentity';
import { assertCanonicalDocumentPayload } from './canonicalDocumentValidation';
import { createCanonicalSyncChange } from './canonicalSyncChange';
import { RemoteSyncDeviceNotJoinedError, RemoteSyncDeviceRevokedError } from './remoteSyncErrors';
import type { DatasetMutationLock, OfficialSyncProtocolRuntime } from './officialSyncProtocol';
import type { CleanupCapabilityProjection } from './datasetOverview';
import {
  assertCleanupAuthorization,
  assertDatasetMutationAvailable,
  cleanupAuthorizationDeviceId,
  cleanupAuthorizationRequest,
  type ProtocolAuthorization,
} from './protocolAuthorization';
import {
  applyRejoinRecoveryDecision,
  getPendingRejoinRecoveryEntry,
  planRejoinRecoveryDecision,
  previewRejoinRecoveryEntry,
  reconsiderHeldRejoinRecoveryEntries,
  serializeRecoveryRetryDocuments,
} from './rejoinRecoveryModel';
import type {
  CanonicalSyncDocument,
  CanonicalSyncChange,
  JoinedDeviceIdentity,
  RejoinRecoveryBatch,
  RejoinRecoveryPreview,
  SubmitRejoinRecoveryBatchInput,
  GetSubmittedRejoinRecoveryBatchInput,
  ReviewRejoinRecoveryBatchInput,
} from './types';

export interface RejoinRecoveryAuthorizationSnapshot {
  activeDatasetMutation?: DatasetMutationLock;
  authorizationDevice?: JoinedDeviceIdentity;
  authorizationCapability?: CleanupCapabilityProjection;
}

export interface RejoinRecoverySubmissionSnapshot extends RejoinRecoveryAuthorizationSnapshot {
  existingBatch?: RejoinRecoveryBatch;
  submittingDevice?: JoinedDeviceIdentity;
  revokedDevice?: JoinedDeviceIdentity;
}

export interface RejoinRecoveryBatchSnapshot<
  TPayload = unknown,
> extends RejoinRecoveryAuthorizationSnapshot {
  batch?: RejoinRecoveryBatch<TPayload>;
  existingDocuments: Array<CanonicalSyncDocument<TPayload> | undefined>;
  currentCursor: number;
}

export interface RejoinRecoveryBatchesSnapshot extends RejoinRecoveryAuthorizationSnapshot {
  batches: RejoinRecoveryBatch[];
}

export interface RejoinRecoverySubmittedBatchSnapshot<TPayload = unknown> {
  submittingDevice?: JoinedDeviceIdentity;
  batch?: RejoinRecoveryBatch<TPayload>;
}

export interface RejoinRecoveryProtocolMutation<TResult> {
  batchToWrite?: RejoinRecoveryBatch;
  documentsToWrite: CanonicalSyncDocument[];
  changesToAppend: CanonicalSyncChange[];
  nextCursor?: number;
  result: TResult;
}

export interface RejoinRecoverySubmissionRequest {
  batchId?: string;
  datasetId: string;
  submittingDeviceId: string;
  revokedDeviceId: string;
}

export interface RejoinRecoveryBatchRequest {
  datasetId: string;
  batchId: string;
  authorizationDeviceId?: string;
  /**
   * Entries whose Canonical documents must be read inside the review transaction.
   * Omit only for full-batch reads such as preview; mutation paths should name the
   * entries they can actually approve so provider access-call budgets stay bounded.
   */
  canonicalReadEntryIds?: string[];
}

export interface RejoinRecoverySubmittedBatchRequest {
  datasetId: string;
  batchId: string;
  submittingDeviceId: string;
}

export type RejoinRecoveryAuthorizer = (snapshot: RejoinRecoveryAuthorizationSnapshot) => void;

export interface RejoinRecoveryProtocolStore {
  withSubmissionTransaction<TResult>(
    request: RejoinRecoverySubmissionRequest,
    decide: (snapshot: RejoinRecoverySubmissionSnapshot) => RejoinRecoveryProtocolMutation<TResult>
  ): Promise<TResult>;
  readBatches(
    datasetId: string,
    authorizationDeviceId: string | undefined,
    authorize: RejoinRecoveryAuthorizer
  ): Promise<RejoinRecoveryBatchesSnapshot>;
  readBatch<TPayload = unknown>(
    request: RejoinRecoveryBatchRequest,
    authorize: RejoinRecoveryAuthorizer
  ): Promise<RejoinRecoveryBatchSnapshot<TPayload>>;
  readSubmittedBatch<TPayload = unknown>(
    request: RejoinRecoverySubmittedBatchRequest
  ): Promise<RejoinRecoverySubmittedBatchSnapshot<TPayload>>;
  withBatchTransaction<TResult>(
    request: RejoinRecoveryBatchRequest,
    authorize: RejoinRecoveryAuthorizer,
    decide: (snapshot: RejoinRecoveryBatchSnapshot) => RejoinRecoveryProtocolMutation<TResult>
  ): Promise<TResult>;
}

interface RejoinRecoveryReviewPolicyInput {
  datasetId: string;
  batchId: string;
  decisions: ReviewRejoinRecoveryBatchInput['decisions'];
  authorization: ProtocolAuthorization;
  actorDeviceId?: string;
}

interface RejoinRecoveryReconsiderationPolicyInput {
  datasetId: string;
  batchId: string;
  entryIds: string[];
  authorization: ProtocolAuthorization;
}

/** Transactional submission and review of data retained after a device rejoins. */
export class RejoinRecoveryProtocol {
  constructor(
    private readonly rejoinRecoveryProtocolStore: RejoinRecoveryProtocolStore,
    private readonly runtime: OfficialSyncProtocolRuntime
  ) {}

  async submitBatch<TPayload = unknown>(
    input: SubmitRejoinRecoveryBatchInput<TPayload>
  ): Promise<RejoinRecoveryBatch<TPayload>> {
    if (input.documents.length === 0) {
      throw new Error('Rejoin recovery batch must contain at least one document.');
    }
    assertUniqueRejoinRecoveryDocumentTargets(input.documents);
    input.documents.forEach(assertCanonicalDocumentPayload);
    if (input.submissionId !== undefined && !/^[a-zA-Z0-9_-]{1,128}$/.test(input.submissionId)) {
      throw new Error('Rejoin recovery submission identity is invalid.');
    }
    const batch: RejoinRecoveryBatch<TPayload> = {
      batchId: input.submissionId ?? this.runtime.randomId(),
      datasetId: input.datasetId,
      revokedDeviceId: input.revokedDeviceId,
      submittedByDeviceId: input.deviceId,
      submittedAt: this.runtime.now(),
      status: 'pending',
      entries: input.documents.map(document => ({
        entryId: this.runtime.randomId(),
        status: 'pending',
        document: structuredClone(document),
      })),
    };
    return this.rejoinRecoveryProtocolStore.withSubmissionTransaction(
      {
        datasetId: input.datasetId,
        submittingDeviceId: input.deviceId,
        revokedDeviceId: input.revokedDeviceId,
        ...(input.submissionId === undefined ? {} : { batchId: input.submissionId }),
      },
      snapshot => {
        assertDatasetMutationAvailable(snapshot.activeDatasetMutation, input.datasetId);
        if (!snapshot.submittingDevice || snapshot.submittingDevice.revokedAt !== undefined) {
          throw new Error(`Remote sync device is not joined to dataset ${input.datasetId}.`);
        }
        if (!snapshot.revokedDevice || snapshot.revokedDevice.revokedAt === undefined) {
          throw new Error('Rejoin recovery requires a formerly revoked device.');
        }
        if (snapshot.existingBatch) {
          const existing = snapshot.existingBatch;
          if (
            existing.submittedByDeviceId !== input.deviceId ||
            existing.revokedDeviceId !== input.revokedDeviceId ||
            serializeRecoveryRetryDocuments(existing.entries.map(entry => entry.document)) !==
              serializeRecoveryRetryDocuments(input.documents)
          ) {
            throw new Error(
              'Rejoin recovery submission identity already belongs to different data.'
            );
          }
          return rejoinRecoveryProtocolMutation({
            result: structuredClone(existing) as RejoinRecoveryBatch<TPayload>,
          });
        }
        return rejoinRecoveryProtocolMutation({
          batchToWrite: batch as RejoinRecoveryBatch,
          result: batch,
        });
      }
    );
  }

  async getSubmittedBatch<TPayload = unknown>(
    input: GetSubmittedRejoinRecoveryBatchInput
  ): Promise<RejoinRecoveryBatch<TPayload>> {
    const snapshot = await this.rejoinRecoveryProtocolStore.readSubmittedBatch<TPayload>({
      datasetId: input.datasetId,
      submittingDeviceId: input.deviceId,
      batchId: input.batchId,
    });
    if (!snapshot.submittingDevice) {
      throw new RemoteSyncDeviceNotJoinedError(input.datasetId, input.deviceId);
    }
    if (snapshot.submittingDevice.revokedAt !== undefined) {
      throw new RemoteSyncDeviceRevokedError(input.datasetId, input.deviceId);
    }
    if (!snapshot.batch) {
      throw new Error(`Rejoin recovery batch not found: ${input.batchId}`);
    }
    if (snapshot.batch.submittedByDeviceId !== input.deviceId) {
      throw new Error(
        `Rejoin recovery batch ${input.batchId} was not submitted by Remote sync device ${input.deviceId}.`
      );
    }
    return structuredClone(snapshot.batch);
  }

  async listBatches(
    datasetId: string,
    access: ProtocolAuthorization
  ): Promise<RejoinRecoveryBatch[]> {
    const snapshot = await this.rejoinRecoveryProtocolStore.readBatches(
      datasetId,
      cleanupAuthorizationDeviceId(access),
      authorization =>
        assertCleanupAuthorization(authorization, datasetId, access, this.runtime, 'read')
    );
    return snapshot.batches
      .slice()
      .sort((left, right) => left.submittedAt - right.submittedAt)
      .map(batch => structuredClone(batch));
  }

  async previewBatch<TPayload>(
    datasetId: string,
    batchId: string,
    access: ProtocolAuthorization
  ): Promise<RejoinRecoveryPreview<TPayload>> {
    const snapshot = await this.rejoinRecoveryProtocolStore.readBatch<TPayload>(
      {
        datasetId,
        batchId,
        ...cleanupAuthorizationRequest(access),
      },
      authorization =>
        assertCleanupAuthorization(authorization, datasetId, access, this.runtime, 'read')
    );
    if (!snapshot.batch) {
      throw new Error(`Rejoin recovery batch not found: ${batchId}`);
    }
    assertUniqueRejoinRecoveryDocumentTargets(snapshot.batch.entries.map(entry => entry.document));
    return {
      batch: structuredClone(snapshot.batch),
      entries: snapshot.batch.entries.map((entry, index) =>
        structuredClone(previewRejoinRecoveryEntry(snapshot.existingDocuments[index], entry))
      ),
    };
  }

  async reviewBatch(input: RejoinRecoveryReviewPolicyInput): Promise<RejoinRecoveryBatch> {
    return this.rejoinRecoveryProtocolStore.withBatchTransaction(
      {
        datasetId: input.datasetId,
        batchId: input.batchId,
        ...cleanupAuthorizationRequest(input.authorization),
        canonicalReadEntryIds: input.decisions
          .filter(decision => decision.action === 'approve')
          .map(decision => decision.entryId),
      },
      authorization =>
        assertCleanupAuthorization(
          authorization,
          input.datasetId,
          input.authorization,
          this.runtime
        ),
      snapshot => {
        if (!snapshot.batch) {
          throw new Error(`Rejoin recovery batch not found: ${input.batchId}`);
        }
        assertUniqueRejoinRecoveryDocumentTargets(
          snapshot.batch.entries.map(entry => entry.document)
        );
        const actorDeviceId =
          input.actorDeviceId ?? cleanupAuthorizationDeviceId(input.authorization);
        if (!actorDeviceId) {
          throw new Error('Rejoin recovery review requires an attributed actor.');
        }
        const batch = structuredClone(snapshot.batch);
        const documentsToWrite: CanonicalSyncDocument[] = [];
        const changesToAppend: CanonicalSyncChange[] = [];
        let nextCursor = snapshot.currentCursor;

        for (const decision of input.decisions) {
          const entry = getPendingRejoinRecoveryEntry(batch, decision.entryId);
          const entryIndex = batch.entries.findIndex(
            candidate => candidate.entryId === entry.entryId
          );
          const existing =
            decision.action === 'approve' ? snapshot.existingDocuments[entryIndex] : undefined;
          const decisionPlan = planRejoinRecoveryDecision(entry, decision, existing);
          if (decisionPlan.documentCandidate) {
            assertCanonicalDocumentPayload(decisionPlan.documentCandidate);
            const updatedAt = this.runtime.now();
            const committedDocument: CanonicalSyncDocument = {
              ...decisionPlan.documentCandidate,
              datasetId: input.datasetId,
              revision: (existing?.revision ?? 0) + 1,
              updatedAt,
              updatedByDeviceId: actorDeviceId,
            };
            nextCursor += 1;
            documentsToWrite.push(committedDocument);
            changesToAppend.push({
              ...createCanonicalSyncChange(
                input.datasetId,
                nextCursor,
                committedDocument,
                updatedAt
              ),
              ...(decision.action === 'approve' && decision.resolution === 'use-submitted'
                ? {
                    authoritativeReplacement: {
                      kind: 'rejoin-review' as const,
                      sourceId: input.batchId,
                      entryId: entry.entryId,
                    },
                  }
                : {}),
            });
          }
          applyRejoinRecoveryDecision(batch, entry, decisionPlan.nextStatus);
        }

        return rejoinRecoveryProtocolMutation({
          batchToWrite: batch,
          documentsToWrite,
          changesToAppend,
          ...(changesToAppend.length > 0 ? { nextCursor } : {}),
          result: batch,
        });
      }
    );
  }

  async reconsiderEntries(
    input: RejoinRecoveryReconsiderationPolicyInput
  ): Promise<RejoinRecoveryBatch> {
    return this.rejoinRecoveryProtocolStore.withBatchTransaction(
      {
        datasetId: input.datasetId,
        batchId: input.batchId,
        ...cleanupAuthorizationRequest(input.authorization),
        canonicalReadEntryIds: [],
      },
      authorization =>
        assertCleanupAuthorization(
          authorization,
          input.datasetId,
          input.authorization,
          this.runtime
        ),
      snapshot => {
        if (!snapshot.batch) {
          throw new Error(`Rejoin recovery batch not found: ${input.batchId}`);
        }
        const batch = structuredClone(snapshot.batch);
        reconsiderHeldRejoinRecoveryEntries(batch, input.entryIds);
        return rejoinRecoveryProtocolMutation({ batchToWrite: batch, result: batch });
      }
    );
  }
}

function rejoinRecoveryProtocolMutation<TResult>(
  input: Partial<Omit<RejoinRecoveryProtocolMutation<TResult>, 'result'>> &
    Pick<RejoinRecoveryProtocolMutation<TResult>, 'result'>
): RejoinRecoveryProtocolMutation<TResult> {
  return {
    ...(input.batchToWrite === undefined ? {} : { batchToWrite: input.batchToWrite }),
    documentsToWrite: input.documentsToWrite ?? [],
    changesToAppend: input.changesToAppend ?? [],
    ...(input.nextCursor === undefined ? {} : { nextCursor: input.nextCursor }),
    result: input.result,
  };
}

function assertUniqueRejoinRecoveryDocumentTargets(
  documents: SubmitRejoinRecoveryBatchInput['documents']
): void {
  const documentKeys = new Set<string>();
  for (const document of documents) {
    const documentKey = createCanonicalDocumentKey(document.documentType, document.documentId);
    if (documentKeys.has(documentKey)) {
      throw new Error(
        `Rejoin recovery batch contains duplicate Canonical document target: ${documentKey}`
      );
    }
    documentKeys.add(documentKey);
  }
}
