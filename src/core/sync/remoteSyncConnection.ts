import { createEventSyncScope, type EventSyncScope } from './eventSyncScopeModel';
import {
  getSupportedRemoteSyncBackend,
  type DatasetJoinInvitation,
  type SupportedBackendConnection,
} from './supportedRemoteSyncBackend';
import { clearRecentSyncChanges } from './recentSyncChanges';
import type { JoinDatasetInput } from './types';

const CONNECTION_STORAGE_KEY = 'maneuver.remoteSync.connection';
const REMOTE_SYNC_CONNECTION_VERSION = 2;
const FORBIDDEN_STORED_KEY = /credential|secret/i;

export interface RemoteSyncDeviceDefaults {
  deviceDisplayName: string;
  eventKeys?: string[];
  /** @deprecated Use eventKeys. Retained for v1 join-artifact compatibility. */
  scopeKey?: string;
}

/**
 * What a joined device saves. Never add the invite's secret here. It is needed only
 * while joining. `supportedBackend` is read only by the backend's own code.
 */
export interface RemoteSyncConnection {
  connectionVersion: 2;
  datasetId: string;
  datasetName: string;
  supportedBackend: SupportedBackendConnection;
  deviceId: string;
  deviceDisplayName: string;
  eventSyncScope: EventSyncScope;
  joinedAt: number;
  queueState: 'not-started' | 'ready';
}

export type ParseJoinArtifactResult =
  | { ok: true; artifact: DatasetJoinInvitation }
  | { ok: false; error: string };

export function parseDatasetJoinArtifact(rawArtifact: string): ParseJoinArtifactResult {
  return getSupportedRemoteSyncBackend().decodeJoinArtifact(rawArtifact);
}

export function createRemoteSyncConnection(
  invitation: DatasetJoinInvitation,
  defaults: RemoteSyncDeviceDefaults
): RemoteSyncConnection {
  return {
    connectionVersion: REMOTE_SYNC_CONNECTION_VERSION,
    datasetId: invitation.datasetId,
    datasetName: invitation.datasetName,
    supportedBackend: invitation.supportedBackend,
    deviceId: crypto.randomUUID(),
    deviceDisplayName: defaults.deviceDisplayName,
    eventSyncScope: createEventSyncScope(
      defaults.eventKeys ??
        invitation.recommendedEventKeys ??
        (defaults.scopeKey ? [defaults.scopeKey] : undefined)
    ),
    joinedAt: Date.now(),
    queueState: 'not-started',
  };
}

export function createJoinDatasetInput(
  invitation: DatasetJoinInvitation,
  connection: RemoteSyncConnection
): JoinDatasetInput {
  return {
    datasetId: invitation.datasetId,
    credentialId: invitation.credentialId,
    credentialSecret: invitation.credentialSecret,
    deviceId: connection.deviceId,
    deviceDisplayName: connection.deviceDisplayName,
  };
}

export function loadRemoteSyncConnection(): RemoteSyncConnection | null {
  if (typeof window === 'undefined') return null;

  const stored = window.localStorage.getItem(CONNECTION_STORAGE_KEY);
  if (!stored) return null;

  try {
    const parsed: unknown = JSON.parse(stored);
    if (!isStoredConnectionShape(parsed) || containsForbiddenStoredKey(parsed)) {
      removeStoredConnection();
      return null;
    }

    const supportedBackend = getSupportedRemoteSyncBackend().decodeStoredConnection(
      parsed.supportedBackend
    );
    if (!supportedBackend || containsForbiddenStoredKey(supportedBackend)) {
      removeStoredConnection();
      return null;
    }

    return {
      connectionVersion: REMOTE_SYNC_CONNECTION_VERSION,
      datasetId: parsed.datasetId,
      datasetName: parsed.datasetName,
      supportedBackend,
      deviceId: parsed.deviceId,
      deviceDisplayName: parsed.deviceDisplayName,
      eventSyncScope: readEventSyncScope(parsed.eventSyncScope),
      joinedAt: parsed.joinedAt,
      queueState: parsed.queueState,
    };
  } catch {
    removeStoredConnection();
    return null;
  }
}

export function saveRemoteSyncConnection(connection: RemoteSyncConnection): void {
  if (typeof window === 'undefined') return;

  const supportedBackend = getSupportedRemoteSyncBackend().decodeStoredConnection(
    connection.supportedBackend
  );
  if (!supportedBackend || containsForbiddenStoredKey(supportedBackend)) {
    throw new Error('Remote sync connection contains unsupported durable backend data.');
  }

  const durableConnection: RemoteSyncConnection = {
    connectionVersion: REMOTE_SYNC_CONNECTION_VERSION,
    datasetId: connection.datasetId,
    datasetName: connection.datasetName,
    supportedBackend,
    deviceId: connection.deviceId,
    deviceDisplayName: connection.deviceDisplayName,
    eventSyncScope: createEventSyncScope(connection.eventSyncScope.eventKeys),
    joinedAt: connection.joinedAt,
    queueState: connection.queueState,
  };

  window.localStorage.setItem(CONNECTION_STORAGE_KEY, JSON.stringify(durableConnection));
  dispatchConnectionChanged();
}

export function clearRemoteSyncConnection(): void {
  if (typeof window === 'undefined') return;

  removeStoredConnection();
  clearRecentSyncChanges();
  dispatchConnectionChanged();
}

function isStoredConnectionShape(value: unknown): value is {
  connectionVersion: 2;
  datasetId: string;
  datasetName: string;
  supportedBackend: unknown;
  deviceId: string;
  deviceDisplayName: string;
  eventSyncScope: unknown;
  joinedAt: number;
  queueState: 'not-started' | 'ready';
} {
  return (
    isRecord(value) &&
    value.connectionVersion === REMOTE_SYNC_CONNECTION_VERSION &&
    isNonEmptyString(value.datasetId) &&
    isNonEmptyString(value.datasetName) &&
    isNonEmptyString(value.deviceId) &&
    isNonEmptyString(value.deviceDisplayName) &&
    typeof value.joinedAt === 'number' &&
    Number.isFinite(value.joinedAt) &&
    (value.queueState === 'not-started' || value.queueState === 'ready') &&
    isStoredEventSyncScope(value.eventSyncScope)
  );
}

function isStoredEventSyncScope(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value.mode === 'all' || value.mode === 'selected') &&
    Array.isArray(value.eventKeys) &&
    value.eventKeys.every(eventKey => typeof eventKey === 'string')
  );
}

function readEventSyncScope(value: unknown): EventSyncScope {
  if (!isRecord(value) || !Array.isArray(value.eventKeys)) return createEventSyncScope();

  return createEventSyncScope(
    value.eventKeys.filter((eventKey): eventKey is string => typeof eventKey === 'string')
  );
}

function containsForbiddenStoredKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsForbiddenStoredKey);
  if (!isRecord(value)) return false;

  return Object.entries(value).some(
    ([key, child]) => FORBIDDEN_STORED_KEY.test(key) || containsForbiddenStoredKey(child)
  );
}

function removeStoredConnection(): void {
  window.localStorage.removeItem(CONNECTION_STORAGE_KEY);
}

function dispatchConnectionChanged(): void {
  window.dispatchEvent(new CustomEvent('remoteSyncConnectionChanged'));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
