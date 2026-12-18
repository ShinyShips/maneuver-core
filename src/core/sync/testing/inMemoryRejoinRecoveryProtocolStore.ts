import { createCanonicalDocumentKey } from '../canonicalDocumentIdentity';
import type { CleanupCapabilityProjection } from '../datasetOverview';
import type {
  RejoinRecoveryAuthorizer,
  RejoinRecoveryBatchRequest,
  RejoinRecoveryBatchSnapshot,
  RejoinRecoveryBatchesSnapshot,
  RejoinRecoveryProtocolMutation,
  RejoinRecoveryProtocolStore,
  RejoinRecoverySubmissionRequest,
  RejoinRecoverySubmissionSnapshot,
  RejoinRecoverySubmittedBatchRequest,
  RejoinRecoverySubmittedBatchSnapshot,
} from '../rejoinRecoveryProtocol';
import type {
  CanonicalSyncChange,
  CanonicalSyncDocument,
  JoinedDeviceIdentity,
  RejoinRecoveryBatch,
} from '../types';

export interface InMemoryRejoinRecoveryProtocolDataset {
  devices: Map<string, JoinedDeviceIdentity>;
  cleanupCapabilities: Map<string, CleanupCapabilityProjection>;
  currentDocuments: Map<string, CanonicalSyncDocument>;
  changes: CanonicalSyncChange[];
  rejoinRecoveryBatches: Map<string, RejoinRecoveryBatch>;
  cursor: number;
}

export interface InMemoryRejoinRecoveryProtocolStoreOptions {
  loadDataset(datasetId: string): InMemoryRejoinRecoveryProtocolDataset | undefined;
}

export class InMemoryRejoinRecoveryProtocolStore implements RejoinRecoveryProtocolStore {
  constructor(private readonly options: InMemoryRejoinRecoveryProtocolStoreOptions) {}

  async withSubmissionTransaction<TResult>(
    request: RejoinRecoverySubmissionRequest,
    decide: (snapshot: RejoinRecoverySubmissionSnapshot) => RejoinRecoveryProtocolMutation<TResult>
  ): Promise<TResult> {
    const dataset = this.requireDataset(request.datasetId);
    const plan = decide({
      ...(request.batchId === undefined
        ? {}
        : { existingBatch: dataset.rejoinRecoveryBatches.get(request.batchId) }),
      submittingDevice: dataset.devices.get(request.submittingDeviceId),
      revokedDevice: dataset.devices.get(request.revokedDeviceId),
    });
    applyMutation(dataset, plan);
    return structuredClone(plan.result);
  }

  async readBatches(
    datasetId: string,
    authorizationDeviceId: string | undefined,
    authorize: RejoinRecoveryAuthorizer
  ): Promise<RejoinRecoveryBatchesSnapshot> {
    const dataset = this.requireDataset(datasetId);
    const authorization = authorizationSnapshot(dataset, authorizationDeviceId);
    authorize(authorization);
    return {
      ...authorization,
      batches: [...dataset.rejoinRecoveryBatches.values()].map(batch => structuredClone(batch)),
    };
  }

  async readBatch<TPayload = unknown>(
    request: RejoinRecoveryBatchRequest,
    authorize: RejoinRecoveryAuthorizer
  ): Promise<RejoinRecoveryBatchSnapshot<TPayload>> {
    const dataset = this.requireDataset(request.datasetId);
    authorize(authorizationSnapshot(dataset, request.authorizationDeviceId));
    return createBatchSnapshot<TPayload>(dataset, request);
  }

  async readSubmittedBatch<TPayload = unknown>(
    request: RejoinRecoverySubmittedBatchRequest
  ): Promise<RejoinRecoverySubmittedBatchSnapshot<TPayload>> {
    const dataset = this.requireDataset(request.datasetId);
    const batch = dataset.rejoinRecoveryBatches.get(request.batchId) as
      | RejoinRecoveryBatch<TPayload>
      | undefined;
    return {
      ...(dataset.devices.has(request.submittingDeviceId)
        ? {
            submittingDevice: structuredClone(dataset.devices.get(request.submittingDeviceId)!),
          }
        : {}),
      ...(batch === undefined ? {} : { batch: structuredClone(batch) }),
    };
  }

  async withBatchTransaction<TResult>(
    request: RejoinRecoveryBatchRequest,
    authorize: RejoinRecoveryAuthorizer,
    decide: (snapshot: RejoinRecoveryBatchSnapshot) => RejoinRecoveryProtocolMutation<TResult>
  ): Promise<TResult> {
    const dataset = this.requireDataset(request.datasetId);
    authorize(authorizationSnapshot(dataset, request.authorizationDeviceId));
    const plan = decide(createBatchSnapshot(dataset, request));
    applyMutation(dataset, plan);
    return structuredClone(plan.result);
  }

  private requireDataset(datasetId: string): InMemoryRejoinRecoveryProtocolDataset {
    const dataset = this.options.loadDataset(datasetId);
    if (!dataset) {
      throw new Error(`Remote sync dataset not found: ${datasetId}`);
    }
    return dataset;
  }
}

function authorizationSnapshot(
  dataset: InMemoryRejoinRecoveryProtocolDataset,
  authorizationDeviceId?: string
) {
  if (authorizationDeviceId === undefined) return {};
  return {
    authorizationDevice: dataset.devices.get(authorizationDeviceId),
    authorizationCapability: [...dataset.cleanupCapabilities.values()].find(
      capability => capability.deviceId === authorizationDeviceId
    ),
  };
}

function createBatchSnapshot<TPayload = unknown>(
  dataset: InMemoryRejoinRecoveryProtocolDataset,
  request: RejoinRecoveryBatchRequest
): RejoinRecoveryBatchSnapshot<TPayload> {
  const batch = dataset.rejoinRecoveryBatches.get(request.batchId) as
    | RejoinRecoveryBatch<TPayload>
    | undefined;
  const canonicalReadEntryIds = new Set(
    request.canonicalReadEntryIds ?? batch?.entries.map(entry => entry.entryId) ?? []
  );
  return {
    ...authorizationSnapshot(dataset, request.authorizationDeviceId),
    ...(batch === undefined ? {} : { batch: structuredClone(batch) }),
    existingDocuments:
      batch?.entries.map(entry =>
        canonicalReadEntryIds.has(entry.entryId)
          ? structuredClone(
              dataset.currentDocuments.get(
                createCanonicalDocumentKey(entry.document.documentType, entry.document.documentId)
              ) as CanonicalSyncDocument<TPayload> | undefined
            )
          : undefined
      ) ?? [],
    currentCursor: dataset.cursor,
  };
}

function applyMutation<TResult>(
  dataset: InMemoryRejoinRecoveryProtocolDataset,
  mutation: RejoinRecoveryProtocolMutation<TResult>
): void {
  if (mutation.batchToWrite) {
    dataset.rejoinRecoveryBatches.set(
      mutation.batchToWrite.batchId,
      structuredClone(mutation.batchToWrite)
    );
  }
  for (const document of mutation.documentsToWrite) {
    dataset.currentDocuments.set(
      createCanonicalDocumentKey(document.documentType, document.documentId),
      structuredClone(document)
    );
  }
  dataset.changes.push(...structuredClone(mutation.changesToAppend));
  if (mutation.nextCursor !== undefined) {
    dataset.cursor = mutation.nextCursor;
  }
}
