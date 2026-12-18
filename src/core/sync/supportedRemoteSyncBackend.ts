import type { CleanupDeviceClient, ScoutRemoteSyncClient } from './types';

export type JsonPrimitive = boolean | number | string | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export interface SupportedBackendConnection {
  adapterId: string;
  descriptor: { [key: string]: JsonValue };
}

export interface DatasetJoinInvitation {
  datasetId: string;
  datasetName: string;
  credentialId: string;
  credentialSecret: string;
  supportedBackend: SupportedBackendConnection;
  recommendedEventKeys?: string[];
}

export interface CleanupProvisioningInvitation {
  datasetId: string;
  datasetName: string;
  cleanupCredentialId: string;
  cleanupCredentialSecret: string;
  cleanupCredentialExpiresAt?: number;
  provisionedDeviceId: string;
  supportedBackend: SupportedBackendConnection;
}

export type BackendArtifactDecodeResult<TArtifact> =
  | { ok: true; artifact: TArtifact }
  | { ok: false; error: string };

export interface SupportedRemoteSyncBackend {
  readonly adapterId: string;
  decodeJoinArtifact(rawArtifact: string): BackendArtifactDecodeResult<DatasetJoinInvitation>;
  decodeCleanupProvisioningArtifact(
    rawArtifact: string
  ): BackendArtifactDecodeResult<CleanupProvisioningInvitation>;
  decodeStoredConnection(value: unknown): SupportedBackendConnection | null;
  createScoutClient(connection: SupportedBackendConnection): ScoutRemoteSyncClient;
  createCleanupDeviceClient(connection: SupportedBackendConnection): CleanupDeviceClient;
  connectionsMatch(left: SupportedBackendConnection, right: SupportedBackendConnection): boolean;
  disconnect?(connection: SupportedBackendConnection): Promise<void>;
}

let configuredBackend: SupportedRemoteSyncBackend | null = null;

export function configureSupportedRemoteSyncBackend(backend: SupportedRemoteSyncBackend): void {
  if (configuredBackend && configuredBackend !== backend) {
    throw new Error(`Remote sync backend ${configuredBackend.adapterId} is already configured.`);
  }

  configuredBackend = backend;
}

export function getSupportedRemoteSyncBackend(): SupportedRemoteSyncBackend {
  if (!configuredBackend) {
    throw new Error('Remote sync backend composition has not been configured.');
  }

  return configuredBackend;
}

export function resetSupportedRemoteSyncBackendForTesting(): void {
  configuredBackend = null;
}

export function isSupportedBackendConnection(value: unknown): value is SupportedBackendConnection {
  return (
    isRecord(value) &&
    isNonEmptyString(value.adapterId) &&
    isRecord(value.descriptor) &&
    isJsonObject(value.descriptor)
  );
}

function isJsonObject(value: Record<string, unknown>): value is { [key: string]: JsonValue } {
  return Object.values(value).every(isJsonValue);
}

function isJsonValue(value: unknown): value is JsonValue {
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'string' ||
    (typeof value === 'number' && Number.isFinite(value))
  ) {
    return true;
  }

  if (Array.isArray(value)) {
    return value.every(isJsonValue);
  }

  return isRecord(value) && Object.values(value).every(isJsonValue);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
