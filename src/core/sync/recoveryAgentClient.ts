import type {
  CleanupCanonicalDocumentsResult,
  CreatePortableDatasetSnapshotServerLocalInput,
  DatasetActorIdentity,
  DatasetHealth,
  GlobalRejoinResetResult,
  ListRejoinRecoveryBatchesServerLocalInput,
  PortableDatasetSnapshot,
  PortableDatasetSnapshotSummary,
  PreviewRejoinRecoveryBatchServerLocalInput,
  ReconsiderRejectedRejoinEntriesServerLocalInput,
  RejoinRecoveryBatch,
  RejoinRecoveryPreview,
  ResetDatasetForRejoinServerLocalInput,
  RevokeJoinedDeviceResult,
  RestorePortableDatasetSnapshotServerLocalInput,
  ReviewRejoinRecoveryBatchServerLocalInput,
  ServerLocalCleanupCanonicalDocumentsInput,
  ServerLocalRevokeJoinedDeviceInput,
  ServerLocalRestoreResult,
} from './types';
import {
  MAX_PORTABLE_DATASET_SNAPSHOT_BYTES,
  assertPortableDatasetSnapshotIdentity,
  assertPortableDatasetSnapshotSize,
  parsePortableDatasetSnapshotJson,
} from './portableDatasetSnapshot';
import {
  RECOVERY_AGENT_NONCE_HEADER,
  RECOVERY_AGENT_PROTOCOL_VERSION,
  RECOVERY_AGENT_PROTOCOL_VERSION_HEADER,
  RecoveryAgentRequestError,
  type RecoveryAgentHealth,
} from './recoveryAgentProtocol';
import {
  decodeCleanupCanonicalDocumentsResult,
  decodeDatasetHealth,
  decodeGlobalRejoinResetResult,
  decodePortableSnapshot,
  decodePortableSnapshotSummaryList,
  decodeRecoveryAgentFailureEnvelope,
  decodeRecoveryAgentHealth,
  decodeRecoveryAgentSuccessEnvelope,
  decodeRejoinRecoveryBatch,
  decodeRejoinRecoveryBatchList,
  decodeRejoinRecoveryPreview,
  decodeRevokeJoinedDeviceResult,
  decodeServerLocalRestoreResult,
  type RecoveryAgentHealthCandidate,
} from './recoveryAgentResponseDecoders';

export interface RecoveryAgentSnapshotDownload {
  fileName: string;
  blob: Blob;
}

export type RecoveryAgentOperationInput<TInput extends DatasetActorIdentity> = Omit<
  TInput,
  keyof DatasetActorIdentity
>;

export interface RecoveryAgentClient {
  getAgentHealth(): Promise<RecoveryAgentHealth>;
  getDatasetHealth(datasetId: string): Promise<DatasetHealth>;
  cleanupCanonicalDocumentsServerLocal(
    input: RecoveryAgentOperationInput<ServerLocalCleanupCanonicalDocumentsInput>
  ): Promise<CleanupCanonicalDocumentsResult>;
  revokeJoinedDeviceServerLocal(
    input: RecoveryAgentOperationInput<ServerLocalRevokeJoinedDeviceInput>
  ): Promise<RevokeJoinedDeviceResult>;
  resetDatasetForRejoinServerLocal(
    input: RecoveryAgentOperationInput<ResetDatasetForRejoinServerLocalInput>
  ): Promise<GlobalRejoinResetResult>;
  listRejoinRecoveryBatchesServerLocal(
    input: RecoveryAgentOperationInput<ListRejoinRecoveryBatchesServerLocalInput>
  ): Promise<RejoinRecoveryBatch[]>;
  previewRejoinRecoveryBatchServerLocal<TPayload = unknown>(
    input: RecoveryAgentOperationInput<PreviewRejoinRecoveryBatchServerLocalInput>
  ): Promise<RejoinRecoveryPreview<TPayload>>;
  reviewRejoinRecoveryBatchServerLocal(
    input: RecoveryAgentOperationInput<ReviewRejoinRecoveryBatchServerLocalInput>
  ): Promise<RejoinRecoveryBatch>;
  reconsiderRejectedRejoinEntriesServerLocal(
    input: RecoveryAgentOperationInput<ReconsiderRejectedRejoinEntriesServerLocalInput>
  ): Promise<RejoinRecoveryBatch>;
  createPortableDatasetSnapshotServerLocal(
    input: RecoveryAgentOperationInput<CreatePortableDatasetSnapshotServerLocalInput>
  ): Promise<PortableDatasetSnapshot>;
  listPortableDatasetSnapshotsServerLocal(
    datasetId: string
  ): Promise<PortableDatasetSnapshotSummary[]>;
  getPortableDatasetSnapshotServerLocal(
    datasetId: string,
    snapshotId: string
  ): Promise<PortableDatasetSnapshot>;
  restorePortableDatasetSnapshotServerLocal(
    input: RecoveryAgentOperationInput<RestorePortableDatasetSnapshotServerLocalInput>
  ): Promise<ServerLocalRestoreResult>;
  downloadPortableDatasetSnapshot(
    datasetId: string,
    snapshotId: string
  ): Promise<RecoveryAgentSnapshotDownload>;
}

export interface RecoveryAgentClientConfig {
  endpoint: string;
  bearerToken: string;
  nonce: string;
  expectedDeploymentFingerprint: string;
  fetchImplementation?: typeof fetch;
}

type ResponseDecoder<TData> = (value: unknown) => TData;

export function createRecoveryAgentClient(config: RecoveryAgentClientConfig): RecoveryAgentClient {
  const endpoint = normalizeLoopbackEndpoint(config.endpoint);
  const bearerToken = requireSecret(config.bearerToken, 'Recovery agent bearer token', 32);
  const nonce = requireSecret(config.nonce, 'Recovery agent nonce', 16);
  const expectedDeploymentFingerprint = requireDeploymentFingerprint(
    config.expectedDeploymentFingerprint
  );
  const fetchImplementation = config.fetchImplementation ?? globalThis.fetch;

  if (typeof fetchImplementation !== 'function') {
    throw new Error('This environment does not provide fetch for the Recovery agent client.');
  }

  const requestJson = async <TData>(
    method: 'GET' | 'POST',
    path: string,
    decode: ResponseDecoder<TData>,
    body?: unknown
  ): Promise<TData> => {
    const response = await fetchImplementation(`${endpoint}${path}`, {
      method,
      headers: createRequestHeaders(bearerToken, nonce, body !== undefined),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    return readJsonResponse(response, decode);
  };

  let negotiatedHealth: RecoveryAgentHealth | undefined;
  let negotiationPromise: Promise<RecoveryAgentHealth> | undefined;

  const readAndValidateHealth = async (): Promise<RecoveryAgentHealth> => {
    const candidate = await requestJson('GET', '/v1/health', decodeRecoveryAgentHealth);
    assertCompatibleHealth(candidate, expectedDeploymentFingerprint);
    return {
      ...candidate,
      protocolVersion: RECOVERY_AGENT_PROTOCOL_VERSION,
    };
  };

  const negotiate = async (refresh = false): Promise<RecoveryAgentHealth> => {
    if (!refresh && negotiatedHealth) {
      return negotiatedHealth;
    }
    if (!negotiationPromise) {
      negotiationPromise = readAndValidateHealth();
    }
    try {
      negotiatedHealth = await negotiationPromise;
      return negotiatedHealth;
    } finally {
      negotiationPromise = undefined;
    }
  };

  const requestOperationJson = async <TData>(
    method: 'GET' | 'POST',
    path: string,
    decode: ResponseDecoder<TData>,
    body?: unknown
  ): Promise<TData> => {
    await negotiate();
    return requestJson(method, path, decode, body);
  };

  return {
    getAgentHealth: () => negotiate(true),
    getDatasetHealth: datasetId =>
      requestOperationJson<DatasetHealth>(
        'GET',
        `/v1/datasets/${pathSegment(datasetId)}/health`,
        decodeDatasetHealth
      ),
    cleanupCanonicalDocumentsServerLocal: input =>
      requestOperationJson<CleanupCanonicalDocumentsResult>(
        'POST',
        `/v1/datasets/${pathSegment(input.datasetId)}/cleanup`,
        decodeCleanupCanonicalDocumentsResult,
        {
          targets: input.targets,
          reason: input.reason,
        }
      ),
    revokeJoinedDeviceServerLocal: input =>
      requestOperationJson<RevokeJoinedDeviceResult>(
        'POST',
        `/v1/datasets/${pathSegment(input.datasetId)}/devices/${pathSegment(
          input.targetDeviceId
        )}/revoke`,
        decodeRevokeJoinedDeviceResult,
        {}
      ),
    resetDatasetForRejoinServerLocal: input =>
      requestOperationJson<GlobalRejoinResetResult>(
        'POST',
        `/v1/datasets/${pathSegment(input.datasetId)}/global-rejoin-reset`,
        decodeGlobalRejoinResetResult,
        {
          typedDatasetName: input.typedDatasetName,
        }
      ),
    listRejoinRecoveryBatchesServerLocal: input =>
      requestOperationJson<RejoinRecoveryBatch[]>(
        'POST',
        `/v1/datasets/${pathSegment(input.datasetId)}/rejoin-batches/list`,
        decodeRejoinRecoveryBatchList,
        {}
      ),
    previewRejoinRecoveryBatchServerLocal: <TPayload = unknown>(
      input: PreviewRejoinRecoveryBatchServerLocalInput
    ) =>
      requestOperationJson<RejoinRecoveryPreview<TPayload>>(
        'POST',
        `/v1/datasets/${pathSegment(input.datasetId)}/rejoin-batches/${pathSegment(
          input.batchId
        )}/preview`,
        decodeRejoinRecoveryPreview<TPayload>,
        {}
      ),
    reviewRejoinRecoveryBatchServerLocal: input =>
      requestOperationJson<RejoinRecoveryBatch>(
        'POST',
        `/v1/datasets/${pathSegment(input.datasetId)}/rejoin-batches/${pathSegment(
          input.batchId
        )}/review`,
        decodeRejoinRecoveryBatch,
        {
          decisions: input.decisions,
        }
      ),
    reconsiderRejectedRejoinEntriesServerLocal: input =>
      requestOperationJson<RejoinRecoveryBatch>(
        'POST',
        `/v1/datasets/${pathSegment(input.datasetId)}/rejoin-batches/${pathSegment(
          input.batchId
        )}/reconsider`,
        decodeRejoinRecoveryBatch,
        {
          entryIds: input.entryIds,
        }
      ),
    createPortableDatasetSnapshotServerLocal: input =>
      requestOperationJson<PortableDatasetSnapshot>(
        'POST',
        `/v1/datasets/${pathSegment(input.datasetId)}/snapshots`,
        decodePortableSnapshot,
        {
          snapshotLabel: input.snapshotLabel,
        }
      ),
    listPortableDatasetSnapshotsServerLocal: datasetId =>
      requestOperationJson<PortableDatasetSnapshotSummary[]>(
        'GET',
        `/v1/datasets/${pathSegment(datasetId)}/snapshots`,
        decodePortableSnapshotSummaryList
      ),
    getPortableDatasetSnapshotServerLocal: (datasetId, snapshotId) =>
      requestOperationJson<PortableDatasetSnapshot>(
        'GET',
        `/v1/datasets/${pathSegment(datasetId)}/snapshots/${pathSegment(snapshotId)}`,
        decodePortableSnapshot
      ),
    restorePortableDatasetSnapshotServerLocal: input => {
      assertPortableDatasetSnapshotIdentity(input.snapshot, input.datasetId);
      assertPortableDatasetSnapshotSize(input.snapshot);
      return requestOperationJson<ServerLocalRestoreResult>(
        'POST',
        `/v1/datasets/${pathSegment(input.datasetId)}/restore`,
        decodeServerLocalRestoreResult,
        {
          snapshot: input.snapshot,
          warningAccepted: input.warningAccepted,
          typedDatasetName: input.typedDatasetName,
          reason: input.reason,
          emergencyOverrideToken: input.emergencyOverrideToken,
        }
      );
    },
    downloadPortableDatasetSnapshot: async (datasetId, snapshotId) => {
      await negotiate();
      const response = await fetchImplementation(
        `${endpoint}/v1/datasets/${pathSegment(datasetId)}/snapshots/${pathSegment(
          snapshotId
        )}/download`,
        {
          method: 'GET',
          headers: createRequestHeaders(bearerToken, nonce, false),
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
        }
      );

      if (!response.ok) {
        await throwResponseError(response);
      }
      const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
      if (!contentType.startsWith('application/json')) {
        throw invalidResponse(response.status);
      }
      const contentLength = response.headers.get('content-length');
      if (
        contentLength !== null &&
        (!Number.isSafeInteger(Number(contentLength)) ||
          Number(contentLength) < 0 ||
          Number(contentLength) > MAX_PORTABLE_DATASET_SNAPSHOT_BYTES)
      ) {
        throw invalidResponse(response.status);
      }

      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > MAX_PORTABLE_DATASET_SNAPSHOT_BYTES) {
        throw invalidResponse(response.status);
      }
      let snapshot: PortableDatasetSnapshot;
      try {
        snapshot = parsePortableDatasetSnapshotJson(
          new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        );
        assertPortableDatasetSnapshotIdentity(snapshot, datasetId, snapshotId);
      } catch {
        throw invalidResponse(response.status);
      }

      return {
        fileName: readDownloadFileName(response.headers.get('content-disposition')),
        blob: new Blob([bytes], { type: 'application/json' }),
      };
    },
  };
}

function assertCompatibleHealth(
  health: RecoveryAgentHealthCandidate,
  expectedDeploymentFingerprint: string
): void {
  if (health.protocolVersion !== RECOVERY_AGENT_PROTOCOL_VERSION) {
    throw new RecoveryAgentRequestError(
      426,
      'unsupported_protocol_version',
      'Recovery agent protocol is not compatible with this Utilities client.'
    );
  }
  if (health.deploymentFingerprint !== expectedDeploymentFingerprint) {
    throw new RecoveryAgentRequestError(
      409,
      'deployment_mismatch',
      'Recovery agent is connected to a different Remote sync deployment.'
    );
  }
  if (health.maxPortableSnapshotBytes !== MAX_PORTABLE_DATASET_SNAPSHOT_BYTES) {
    throw new RecoveryAgentRequestError(
      426,
      'snapshot_contract_mismatch',
      'Recovery agent portable snapshot contract is not compatible with this client.'
    );
  }
}

function normalizeLoopbackEndpoint(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('Recovery agent endpoint must be a valid loopback URL.');
  }

  if (
    parsed.protocol !== 'http:' ||
    parsed.hostname !== '127.0.0.1' ||
    !parsed.port ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('Recovery agent endpoint must be http://127.0.0.1:<port>.');
  }

  return parsed.origin;
}

function requireSecret(value: string, label: string, minimumLength: number): string {
  if (typeof value !== 'string' || value.length < minimumLength) {
    throw new Error(`${label} is missing or invalid.`);
  }
  return value;
}

function requireDeploymentFingerprint(value: string): string {
  if (typeof value !== 'string' || value.length < 16 || value.length > 512) {
    throw new Error('Expected Recovery deployment fingerprint is missing or invalid.');
  }
  return value;
}

function pathSegment(value: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) {
    throw new Error('Recovery agent request contains an invalid identifier.');
  }
  return encodeURIComponent(value);
}

function createRequestHeaders(bearerToken: string, nonce: string, includesBody: boolean): Headers {
  const headers = new Headers({
    Accept: 'application/json',
    Authorization: `Bearer ${bearerToken}`,
    [RECOVERY_AGENT_NONCE_HEADER]: nonce,
    [RECOVERY_AGENT_PROTOCOL_VERSION_HEADER]: String(RECOVERY_AGENT_PROTOCOL_VERSION),
  });
  if (includesBody) {
    headers.set('Content-Type', 'application/json');
  }
  return headers;
}

async function readJsonResponse<TData>(
  response: Response,
  decode: ResponseDecoder<TData>
): Promise<TData> {
  if (!response.ok) {
    await throwResponseError(response);
  }
  if (!isJsonResponse(response)) {
    throw invalidResponse(response.status);
  }

  let payload: unknown;
  try {
    payload = await response.json();
    return decode(decodeRecoveryAgentSuccessEnvelope(payload));
  } catch (error) {
    if (error instanceof RecoveryAgentRequestError) {
      throw error;
    }
    throw invalidResponse(response.status);
  }
}

async function throwResponseError(response: Response): Promise<never> {
  let payload: unknown;
  try {
    if (!isJsonResponse(response)) {
      throw new Error('Response is not JSON.');
    }
    payload = await response.json();
  } catch {
    payload = undefined;
  }
  const failure = decodeRecoveryAgentFailureEnvelope(payload);
  throw new RecoveryAgentRequestError(
    response.status,
    failure?.error.code ?? 'request_failed',
    failure?.error.message ?? 'Recovery agent request failed.'
  );
}

function isJsonResponse(response: Response): boolean {
  return (response.headers.get('content-type')?.toLowerCase() ?? '').startsWith('application/json');
}

function invalidResponse(status: number): RecoveryAgentRequestError {
  return new RecoveryAgentRequestError(
    status,
    'invalid_response',
    'Recovery agent returned an invalid response.'
  );
}

function readDownloadFileName(contentDisposition: string | null): string {
  const match = contentDisposition?.match(/filename="([A-Za-z0-9._-]+)"/);
  return match?.[1] ?? 'maneuver-portable-dataset-snapshot.json';
}
