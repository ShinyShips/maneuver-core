import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  CanonicalDocumentTarget,
  DatasetActorIdentity,
  PortableDatasetSnapshot,
  RejoinRecoveryDecision,
  ServerLocalRecoveryClient,
} from './types';
import {
  MAX_PORTABLE_DATASET_SNAPSHOT_BYTES,
  decodePortableDatasetSnapshot,
  serializePortableDatasetSnapshotJson,
} from './portableDatasetSnapshot';
import {
  RECOVERY_AGENT_NONCE_HEADER,
  RECOVERY_AGENT_PROTOCOL_VERSION,
  RECOVERY_AGENT_PROTOCOL_VERSION_HEADER,
  type RecoveryAgentFailure,
  type RecoveryAgentHealth,
  type RecoveryAgentSuccess,
} from './recoveryAgentProtocol';

const LOOPBACK_ADDRESS = '127.0.0.1';
const RECOVERY_PRINCIPAL_DISPLAY_NAME = 'Maneuver Recovery agent';
const DEFAULT_MAX_JSON_BODY_BYTES = 64 * 1024 * 1024;
const MAX_DESTRUCTIVE_ITEMS_PER_REQUEST = 200;
const CANONICAL_DOCUMENT_TYPES = new Set([
  'match-scouting-entry',
  'pit-scouting-entry',
  'scout-profile',
]);

export interface ServerLocalRecoveryAgentOptions {
  client: ServerLocalRecoveryClient;
  allowedOrigin: string;
  deploymentFingerprint: string;
  port?: number;
  maxJsonBodyBytes?: number;
  now?: () => number;
  onError?: (error: unknown) => void;
}

export interface RunningServerLocalRecoveryAgent {
  endpoint: string;
  address: typeof LOOPBACK_ADDRESS;
  port: number;
  bearerToken: string;
  nonce: string;
  deploymentFingerprint: string;
  close(): Promise<void>;
}

interface JsonRouteResult {
  kind: 'json';
  data: unknown;
}

interface DownloadRouteResult {
  kind: 'download';
  snapshot: PortableDatasetSnapshot;
  fileName: string;
}

type RouteResult = JsonRouteResult | DownloadRouteResult;

class RecoveryAgentHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'RecoveryAgentHttpError';
  }
}

export async function startServerLocalRecoveryAgent(
  options: ServerLocalRecoveryAgentOptions
): Promise<RunningServerLocalRecoveryAgent> {
  assertNodeOnly();
  const allowedOrigin = normalizeAllowedOrigin(options.allowedOrigin);
  const port = normalizePort(options.port ?? 0);
  const maxJsonBodyBytes = normalizeBodyLimit(
    options.maxJsonBodyBytes ?? DEFAULT_MAX_JSON_BODY_BYTES
  );
  const deploymentFingerprint = normalizeDeploymentFingerprint(options.deploymentFingerprint);
  const bearerToken = randomBytes(32).toString('base64url');
  const nonce = randomBytes(24).toString('base64url');
  const recoveryPrincipal = createRecoveryPrincipal(bearerToken, nonce);
  const now = options.now ?? Date.now;

  const server = createServer((request, response) => {
    void handleRequest({
      request,
      response,
      client: options.client,
      allowedOrigin,
      bearerToken,
      nonce,
      deploymentFingerprint,
      recoveryPrincipal,
      maxJsonBodyBytes,
      now,
      onError: options.onError,
    });
  });
  server.maxHeadersCount = 32;
  server.headersTimeout = 15_000;
  server.requestTimeout = 60_000;
  server.on('clientError', (_error, socket) => {
    if (socket.writable) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    }
  });

  await new Promise<void>((resolve, reject) => {
    const handleStartupError = (error: Error) => {
      server.off('listening', handleListening);
      reject(error);
    };
    const handleListening = () => {
      server.off('error', handleStartupError);
      resolve();
    };
    server.once('error', handleStartupError);
    server.once('listening', handleListening);
    server.listen({ host: LOOPBACK_ADDRESS, port, exclusive: true });
  });

  const address = server.address();
  if (!isLoopbackAddressInfo(address)) {
    await closeServer(server);
    throw new Error('Recovery agent failed to bind exclusively to IPv4 loopback.');
  }
  server.on('error', error => options.onError?.(error));

  let closePromise: Promise<void> | undefined;
  return {
    endpoint: `http://${LOOPBACK_ADDRESS}:${address.port}`,
    address: LOOPBACK_ADDRESS,
    port: address.port,
    bearerToken,
    nonce,
    deploymentFingerprint,
    close() {
      closePromise ??= closeServer(server);
      return closePromise;
    },
  };
}

async function handleRequest(context: {
  request: IncomingMessage;
  response: ServerResponse;
  client: ServerLocalRecoveryClient;
  allowedOrigin: string;
  bearerToken: string;
  nonce: string;
  deploymentFingerprint: string;
  recoveryPrincipal: Readonly<DatasetActorIdentity>;
  maxJsonBodyBytes: number;
  now: () => number;
  onError?: (error: unknown) => void;
}): Promise<void> {
  const { request, response, allowedOrigin } = context;
  setSecurityHeaders(response);
  const origin = readSingleHeader(request.headers, 'origin');

  if (request.method === 'OPTIONS') {
    if (origin !== allowedOrigin) {
      sendFailure(response, 403, 'origin_forbidden', 'Recovery agent origin is not allowed.');
      return;
    }
    setCorsHeaders(response, allowedOrigin);
    response.writeHead(204, {
      'Access-Control-Allow-Headers': `authorization, content-type, ${RECOVERY_AGENT_NONCE_HEADER}, ${RECOVERY_AGENT_PROTOCOL_VERSION_HEADER}`,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Max-Age': '600',
    });
    response.end();
    return;
  }

  if (origin !== allowedOrigin) {
    sendFailure(response, 403, 'origin_forbidden', 'Recovery agent origin is not allowed.');
    return;
  }
  setCorsHeaders(response, allowedOrigin);

  if (!hasValidBearerToken(request.headers, context.bearerToken)) {
    response.setHeader('WWW-Authenticate', 'Bearer');
    sendFailure(response, 401, 'unauthorized', 'Recovery agent authentication failed.');
    return;
  }
  if (
    !constantTimeEqual(
      readSingleHeader(request.headers, RECOVERY_AGENT_NONCE_HEADER),
      context.nonce
    )
  ) {
    sendFailure(response, 403, 'nonce_forbidden', 'Recovery agent nonce is invalid.');
    return;
  }
  if (
    readSingleHeader(request.headers, RECOVERY_AGENT_PROTOCOL_VERSION_HEADER) !==
    String(RECOVERY_AGENT_PROTOCOL_VERSION)
  ) {
    sendFailure(
      response,
      426,
      'unsupported_protocol_version',
      'Recovery agent protocol version is not supported.'
    );
    return;
  }

  try {
    const result = await routeRequest(
      request,
      context.client,
      context.maxJsonBodyBytes,
      context.now,
      context.deploymentFingerprint,
      context.recoveryPrincipal
    );
    if (result.kind === 'download') {
      sendSnapshotDownload(response, result);
    } else {
      sendSuccess(response, result.data);
    }
  } catch (error) {
    if (error instanceof RecoveryAgentHttpError) {
      sendFailure(response, error.status, error.code, error.message);
      return;
    }
    context.onError?.(error);
    sendFailure(response, 500, 'operation_failed', 'Recovery operation failed.');
  }
}

async function routeRequest(
  request: IncomingMessage,
  client: ServerLocalRecoveryClient,
  maxJsonBodyBytes: number,
  now: () => number,
  deploymentFingerprint: string,
  recoveryPrincipal: Readonly<DatasetActorIdentity>
): Promise<RouteResult> {
  const method = request.method ?? '';
  const segments = readPathSegments(request.url);

  if (
    method === 'GET' &&
    segments.length === 2 &&
    segments[0] === 'v1' &&
    segments[1] === 'health'
  ) {
    const health: RecoveryAgentHealth = {
      protocolVersion: RECOVERY_AGENT_PROTOCOL_VERSION,
      status: 'ready',
      checkedAt: now(),
      deploymentFingerprint,
      maxPortableSnapshotBytes: MAX_PORTABLE_DATASET_SNAPSHOT_BYTES,
    };
    return json(health);
  }

  if (segments[0] !== 'v1' || segments[1] !== 'datasets' || segments.length < 4) {
    throw notFound();
  }
  const datasetId = requireIdentifier(segments[2], 'dataset');

  if (method === 'GET' && segments.length === 4 && segments[3] === 'health') {
    return json(await client.getDatasetHealth(datasetId));
  }

  if (method === 'GET' && segments.length === 4 && segments[3] === 'snapshots') {
    return json(await client.listPortableDatasetSnapshotsServerLocal(datasetId));
  }

  if (method === 'GET' && segments[3] === 'snapshots' && segments.length >= 5) {
    const snapshotId = requireIdentifier(segments[4], 'snapshot');
    const snapshot = await client.getPortableDatasetSnapshotServerLocal(datasetId, snapshotId);
    if (segments.length === 5) {
      return json(snapshot);
    }
    if (segments.length === 6 && segments[5] === 'download') {
      return {
        kind: 'download',
        snapshot,
        fileName: createSnapshotFileName(datasetId, snapshotId),
      };
    }
    throw notFound();
  }

  if (method !== 'POST') {
    throw new RecoveryAgentHttpError(
      405,
      'method_not_allowed',
      'Recovery request method is not allowed.'
    );
  }
  const body = await readJsonBody(request, maxJsonBodyBytes);
  rejectCallerSuppliedActor(body);
  const actor = recoveryPrincipal;

  if (segments.length === 4 && segments[3] === 'cleanup') {
    return json(
      await client.cleanupCanonicalDocumentsServerLocal({
        datasetId,
        ...actor,
        targets: readCleanupTargets(body),
        reason: readOptionalString(body, 'reason', 2_000),
      })
    );
  }

  if (segments.length === 6 && segments[3] === 'devices' && segments[5] === 'revoke') {
    return json(
      await client.revokeJoinedDeviceServerLocal({
        datasetId,
        ...actor,
        targetDeviceId: requireIdentifier(segments[4], 'device'),
      })
    );
  }

  if (segments.length === 4 && segments[3] === 'global-rejoin-reset') {
    return json(
      await client.resetDatasetForRejoinServerLocal({
        datasetId,
        ...actor,
        typedDatasetName: readRequiredString(body, 'typedDatasetName', 500, true),
      })
    );
  }

  if (segments[3] === 'rejoin-batches') {
    if (segments.length === 5 && segments[4] === 'list') {
      return json(await client.listRejoinRecoveryBatchesServerLocal({ datasetId, ...actor }));
    }
    if (segments.length === 6) {
      const batchId = requireIdentifier(segments[4], 'Rejoin recovery batch');
      if (segments[5] === 'preview') {
        return json(
          await client.previewRejoinRecoveryBatchServerLocal({
            datasetId,
            batchId,
            ...actor,
          })
        );
      }
      if (segments[5] === 'review') {
        return json(
          await client.reviewRejoinRecoveryBatchServerLocal({
            datasetId,
            batchId,
            ...actor,
            decisions: readRejoinDecisions(body),
          })
        );
      }
      if (segments[5] === 'reconsider') {
        return json(
          await client.reconsiderRejectedRejoinEntriesServerLocal({
            datasetId,
            batchId,
            ...actor,
            entryIds: readStringArray(body, 'entryIds'),
          })
        );
      }
    }
  }

  if (segments.length === 4 && segments[3] === 'snapshots') {
    return json(
      await client.createPortableDatasetSnapshotServerLocal({
        datasetId,
        ...actor,
        snapshotLabel: readRequiredString(body, 'snapshotLabel', 500),
      })
    );
  }

  if (segments.length === 4 && segments[3] === 'restore') {
    return json(
      await client.restorePortableDatasetSnapshotServerLocal({
        datasetId,
        ...actor,
        snapshot: readPortableDatasetSnapshot(body.snapshot),
        warningAccepted: readBoolean(body, 'warningAccepted'),
        typedDatasetName: readRequiredString(body, 'typedDatasetName', 500, true),
        reason: readOptionalString(body, 'reason', 2_000),
        emergencyOverrideToken: readOptionalString(body, 'emergencyOverrideToken', 1_000),
      })
    );
  }

  throw notFound();
}

function readPathSegments(rawUrl: string | undefined): string[] {
  if (!rawUrl) {
    throw notFound();
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl, 'http://127.0.0.1');
  } catch {
    throw new RecoveryAgentHttpError(400, 'invalid_request', 'Recovery request is invalid.');
  }
  if (parsed.search) {
    throw new RecoveryAgentHttpError(400, 'invalid_request', 'Recovery request is invalid.');
  }
  try {
    return parsed.pathname
      .split('/')
      .filter(Boolean)
      .map(segment => decodeURIComponent(segment));
  } catch {
    throw new RecoveryAgentHttpError(400, 'invalid_request', 'Recovery request is invalid.');
  }
}

async function readJsonBody(
  request: IncomingMessage,
  maxJsonBodyBytes: number
): Promise<Record<string, unknown>> {
  const contentType = readSingleHeader(request.headers, 'content-type');
  if (!contentType?.toLowerCase().startsWith('application/json')) {
    throw new RecoveryAgentHttpError(
      415,
      'unsupported_media_type',
      'Recovery requests must use JSON.'
    );
  }
  const contentLength = readSingleHeader(request.headers, 'content-length');
  if (contentLength !== undefined) {
    const declaredLength = Number(contentLength);
    if (!Number.isSafeInteger(declaredLength) || declaredLength < 0) {
      throw new RecoveryAgentHttpError(400, 'invalid_request', 'Recovery request is invalid.');
    }
    if (declaredLength > maxJsonBodyBytes) {
      throw bodyTooLarge();
    }
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.byteLength;
    if (size > maxJsonBodyBytes) {
      request.resume();
      throw bodyTooLarge();
    }
    chunks.push(buffer);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RecoveryAgentHttpError(400, 'invalid_json', 'Recovery request JSON is invalid.');
  }
  if (!isRecord(parsed)) {
    throw new RecoveryAgentHttpError(400, 'invalid_request', 'Recovery request is invalid.');
  }
  return parsed;
}

function rejectCallerSuppliedActor(body: Record<string, unknown>): void {
  if (
    Object.prototype.hasOwnProperty.call(body, 'actorDeviceId') ||
    Object.prototype.hasOwnProperty.call(body, 'actorDisplayName')
  ) {
    throw invalidRequest();
  }
}

function readCleanupTargets(body: Record<string, unknown>): CanonicalDocumentTarget[] {
  if (
    !Array.isArray(body.targets) ||
    body.targets.length === 0 ||
    body.targets.length > MAX_DESTRUCTIVE_ITEMS_PER_REQUEST
  ) {
    throw invalidRequest();
  }
  return body.targets.map(value => {
    if (!isRecord(value)) {
      throw invalidRequest();
    }
    const documentType = readRequiredString(value, 'documentType', 100);
    if (!CANONICAL_DOCUMENT_TYPES.has(documentType)) {
      throw invalidRequest();
    }
    return {
      documentType: documentType as CanonicalDocumentTarget['documentType'],
      documentId: readRequiredString(value, 'documentId', 1_000),
    };
  });
}

function readRejoinDecisions(body: Record<string, unknown>): RejoinRecoveryDecision[] {
  if (!Array.isArray(body.decisions) || body.decisions.length > MAX_DESTRUCTIVE_ITEMS_PER_REQUEST) {
    throw invalidRequest();
  }
  return body.decisions.map(value => {
    if (!isRecord(value)) {
      throw invalidRequest();
    }
    const entryId = readRequiredString(value, 'entryId', 1_000);
    if (value.action === 'reject') {
      return { entryId, action: 'reject' };
    }
    if (
      value.action === 'approve' &&
      (value.resolution === 'smart-merge' || value.resolution === 'use-submitted')
    ) {
      return { entryId, action: 'approve', resolution: value.resolution };
    }
    throw invalidRequest();
  });
}

function readPortableDatasetSnapshot(value: unknown): PortableDatasetSnapshot {
  try {
    return decodePortableDatasetSnapshot(value);
  } catch {
    throw invalidRequest();
  }
}

function readStringArray(body: Record<string, unknown>, key: string): string[] {
  const value = body[key];
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_DESTRUCTIVE_ITEMS_PER_REQUEST ||
    !value.every(item => isNonEmptyString(item) && item.length <= 1_000)
  ) {
    throw invalidRequest();
  }
  return value;
}

function readRequiredString(
  body: Record<string, unknown>,
  key: string,
  maximumLength: number,
  allowEmpty = false
): string {
  const value = body[key];
  if (
    typeof value !== 'string' ||
    (!allowEmpty && value.trim().length === 0) ||
    value.length > maximumLength
  ) {
    throw invalidRequest();
  }
  return value;
}

function readOptionalString(
  body: Record<string, unknown>,
  key: string,
  maximumLength: number
): string | undefined {
  const value = body[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.length > maximumLength) {
    throw invalidRequest();
  }
  return value;
}

function readBoolean(body: Record<string, unknown>, key: string): boolean {
  const value = body[key];
  if (typeof value !== 'boolean') {
    throw invalidRequest();
  }
  return value;
}

function requireIdentifier(value: string | undefined, label: string): string {
  if (!value || value.length > 512 || value.includes('/') || value.includes('\\')) {
    throw new RecoveryAgentHttpError(
      400,
      'invalid_request',
      `Recovery request contains an invalid ${label} identifier.`
    );
  }
  return value;
}

function json(data: unknown): JsonRouteResult {
  return { kind: 'json', data };
}

function sendSuccess(response: ServerResponse, data: unknown): void {
  const payload: RecoveryAgentSuccess<unknown> = { ok: true, data };
  sendJson(response, 200, payload);
}

function sendFailure(
  response: ServerResponse,
  status: number,
  code: string,
  message: string
): void {
  if (response.headersSent || response.writableEnded) {
    response.end();
    return;
  }
  const payload: RecoveryAgentFailure = { ok: false, error: { code, message } };
  sendJson(response, status, payload);
}

function sendJson(response: ServerResponse, status: number, data: unknown): void {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.byteLength,
  });
  response.end(body);
}

function sendSnapshotDownload(response: ServerResponse, result: DownloadRouteResult): void {
  const body = Buffer.from(serializePortableDatasetSnapshotJson(result.snapshot), 'utf8');
  response.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.byteLength,
    'Content-Disposition': `attachment; filename="${result.fileName}"`,
  });
  response.end(body);
}

function setSecurityHeaders(response: ServerResponse): void {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Vary', 'Origin');
}

function setCorsHeaders(response: ServerResponse, allowedOrigin: string): void {
  response.setHeader('Access-Control-Allow-Origin', allowedOrigin);
}

function hasValidBearerToken(headers: IncomingHttpHeaders, expectedToken: string): boolean {
  const authorization = readSingleHeader(headers, 'authorization');
  if (!authorization?.startsWith('Bearer ')) {
    return false;
  }
  return constantTimeEqual(authorization.slice('Bearer '.length), expectedToken);
}

function constantTimeEqual(value: string | undefined, expected: string): boolean {
  if (value === undefined) {
    return false;
  }
  const valueDigest = createHash('sha256').update(value).digest();
  const expectedDigest = createHash('sha256').update(expected).digest();
  return timingSafeEqual(valueDigest, expectedDigest);
}

function createRecoveryPrincipal(
  bearerToken: string,
  nonce: string
): Readonly<DatasetActorIdentity> {
  const principalDigest = createHash('sha256')
    .update('maneuver-recovery-principal\0')
    .update(bearerToken)
    .update('\0')
    .update(nonce)
    .digest('hex');
  return Object.freeze({
    actorDeviceId: `recovery-agent-${principalDigest}`,
    actorDisplayName: RECOVERY_PRINCIPAL_DISPLAY_NAME,
  });
}

function readSingleHeader(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name.toLowerCase()];
  return typeof value === 'string' ? value : undefined;
}

function normalizeAllowedOrigin(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('Recovery agent allowed origin must be an exact URL origin.');
  }
  if (value === 'null' || parsed.origin !== value) {
    throw new Error('Recovery agent allowed origin must be an exact URL origin.');
  }
  return value;
}

function normalizePort(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 65_535) {
    throw new Error('Recovery agent port must be an integer between 0 and 65535.');
  }
  return value;
}

function normalizeBodyLimit(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1_024 || value > 128 * 1024 * 1024) {
    throw new Error('Recovery agent JSON body limit must be between 1 KiB and 128 MiB.');
  }
  return value;
}

function normalizeDeploymentFingerprint(value: string): string {
  if (typeof value !== 'string' || value.length < 16 || value.length > 512) {
    throw new Error('Recovery agent deployment fingerprint is missing or invalid.');
  }
  return value;
}

function createSnapshotFileName(datasetId: string, snapshotId: string): string {
  return `maneuver-${toSafeFileSegment(datasetId)}-${toSafeFileSegment(snapshotId)}.json`;
}

function toSafeFileSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'snapshot';
}

function invalidRequest(): RecoveryAgentHttpError {
  return new RecoveryAgentHttpError(400, 'invalid_request', 'Recovery request is invalid.');
}

function bodyTooLarge(): RecoveryAgentHttpError {
  return new RecoveryAgentHttpError(413, 'body_too_large', 'Recovery request body is too large.');
}

function notFound(): RecoveryAgentHttpError {
  return new RecoveryAgentHttpError(404, 'not_found', 'Recovery agent route was not found.');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isLoopbackAddressInfo(value: string | AddressInfo | null): value is AddressInfo {
  return typeof value === 'object' && value !== null && value.address === LOOPBACK_ADDRESS;
}

function closeServer(server: ReturnType<typeof createServer>): Promise<void> {
  if (!server.listening) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    server.close(error => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

function assertNodeOnly(): void {
  if (typeof process === 'undefined' || process.release?.name !== 'node') {
    throw new Error('The Server-local Recovery agent can run only in a Node process.');
  }
}
