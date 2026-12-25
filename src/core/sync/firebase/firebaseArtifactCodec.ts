import { Base64 } from 'js-base64';
import type {
  BackendArtifactDecodeResult,
  CleanupProvisioningInvitation,
  DatasetJoinInvitation,
  SupportedBackendConnection,
} from '../supportedRemoteSyncBackend';
import type { DatasetCleanupCredential, DatasetJoinCredential, TeamDataset } from '../types';
import type {
  FirebaseRemoteSyncConfig,
  RemoteSyncFirebaseProjectConfig,
} from './remoteSyncFirebaseConfig';

export const FIREBASE_REMOTE_SYNC_ADAPTER_ID = 'maneuver.firebase.firestore.v1';

export interface SerializeFirebaseJoinArtifactInput {
  dataset: TeamDataset;
  credential: DatasetJoinCredential;
  config: FirebaseRemoteSyncConfig;
  recommendedEventKeys?: string[];
}

export interface SerializeFirebaseCleanupArtifactInput {
  dataset: TeamDataset;
  credential: DatasetCleanupCredential;
  provisionedDeviceId: string;
  config: FirebaseRemoteSyncConfig;
}

export function serializeFirebaseJoinArtifact(input: SerializeFirebaseJoinArtifactInput): string {
  return JSON.stringify(
    {
      protocolVersion: 2,
      artifactKind: 'maneuver-team-dataset-join',
      datasetId: input.dataset.datasetId,
      datasetName: input.dataset.displayName,
      credentialId: input.credential.credentialId,
      credentialSecret: input.credential.secret,
      supportedBackend: createFirebaseBackendConnection(input.config),
      recommendedDefaults: {
        eventKeys: normalizeEventKeys(input.recommendedEventKeys),
        queueMode: 'local-first',
      },
    },
    null,
    2
  );
}

export function serializeFirebaseCleanupProvisioningArtifact(
  input: SerializeFirebaseCleanupArtifactInput
): string {
  return JSON.stringify(
    {
      protocolVersion: 2,
      artifactKind: 'maneuver-cleanup-provisioning',
      datasetId: input.dataset.datasetId,
      datasetName: input.dataset.displayName,
      cleanupCredentialId: input.credential.credentialId,
      cleanupCredentialSecret: input.credential.secret,
      ...(input.credential.expiresAt === undefined
        ? {}
        : { cleanupCredentialExpiresAt: input.credential.expiresAt }),
      provisionedDeviceId: input.provisionedDeviceId,
      supportedBackend: createFirebaseBackendConnection(input.config),
    },
    null,
    2
  );
}

export function createFirebaseBackendConnection(
  config: FirebaseRemoteSyncConfig
): SupportedBackendConnection {
  const providerConfig = {
    firebase: compactFirebaseConfig(config.firebase),
    ...(config.firestoreEmulator === undefined
      ? {}
      : { firestoreEmulator: config.firestoreEmulator }),
    ...(config.authEmulator === undefined ? {} : { authEmulator: config.authEmulator }),
  };

  return {
    adapterId: FIREBASE_REMOTE_SYNC_ADAPTER_ID,
    descriptor: {
      payload: Base64.encode(JSON.stringify(providerConfig), true),
    },
  };
}

export function decodeFirebaseJoinArtifact(
  rawArtifact: string
): BackendArtifactDecodeResult<DatasetJoinInvitation> {
  const parsed = parseJsonObject(rawArtifact, 'Join artifact');
  if (!parsed.ok) return parsed;

  if ('cleanupCredentialId' in parsed.value || 'cleanupCredentialSecret' in parsed.value) {
    return {
      ok: false,
      error: 'Cleanup provisioning artifacts cannot be used to join a scouting device.',
    };
  }

  const common = decodeJoinFields(parsed.value);
  if (!common.ok) return common;

  const supportedBackend = decodeArtifactBackend(parsed.value);
  if (!supportedBackend.ok) return supportedBackend;

  return {
    ok: true,
    artifact: {
      ...common.value,
      supportedBackend: supportedBackend.connection,
      recommendedEventKeys: decodeRecommendedEventKeys(parsed.value),
    },
  };
}

export function decodeFirebaseCleanupProvisioningArtifact(
  rawArtifact: string
): BackendArtifactDecodeResult<CleanupProvisioningInvitation> {
  const parsed = parseJsonObject(rawArtifact, 'Cleanup provisioning artifact');
  if (!parsed.ok) return parsed;

  if ('credentialId' in parsed.value || 'credentialSecret' in parsed.value) {
    return { ok: false, error: 'Dataset join artifacts cannot grant cleanup authority.' };
  }

  if (!isNonEmptyString(parsed.value.datasetId) || !isNonEmptyString(parsed.value.datasetName)) {
    return {
      ok: false,
      error: 'Cleanup provisioning artifact is missing dataset identity.',
    };
  }
  if (
    !isNonEmptyString(parsed.value.cleanupCredentialId) ||
    !isNonEmptyString(parsed.value.cleanupCredentialSecret)
  ) {
    return {
      ok: false,
      error: 'Cleanup provisioning artifact is missing Cleanup credential data.',
    };
  }
  if (!isNonEmptyString(parsed.value.provisionedDeviceId)) {
    return {
      ok: false,
      error: 'Cleanup provisioning artifact is missing its target device.',
    };
  }
  if (
    parsed.value.cleanupCredentialExpiresAt !== undefined &&
    typeof parsed.value.cleanupCredentialExpiresAt !== 'number'
  ) {
    return { ok: false, error: 'Cleanup provisioning artifact has an invalid expiry.' };
  }

  const supportedBackend = decodeArtifactBackend(parsed.value);
  if (!supportedBackend.ok) return supportedBackend;

  return {
    ok: true,
    artifact: {
      datasetId: parsed.value.datasetId,
      datasetName: parsed.value.datasetName,
      cleanupCredentialId: parsed.value.cleanupCredentialId,
      cleanupCredentialSecret: parsed.value.cleanupCredentialSecret,
      ...(parsed.value.cleanupCredentialExpiresAt === undefined
        ? {}
        : { cleanupCredentialExpiresAt: parsed.value.cleanupCredentialExpiresAt }),
      provisionedDeviceId: parsed.value.provisionedDeviceId,
      supportedBackend: supportedBackend.connection,
    },
  };
}

export function decodeFirebaseBackendConnection(value: unknown): SupportedBackendConnection | null {
  if (!isRecord(value) || value.adapterId !== FIREBASE_REMOTE_SYNC_ADAPTER_ID) return null;
  if (!isRecord(value.descriptor)) return null;

  const config = decodeFirebaseConfigDescriptor(value.descriptor);
  return config ? createFirebaseBackendConnection(config) : null;
}

export function firebaseConfigFromBackendConnection(
  connection: SupportedBackendConnection
): FirebaseRemoteSyncConfig {
  const decoded = decodeFirebaseBackendConnection(connection);
  if (!decoded) {
    throw new Error('Remote sync connection does not contain a supported Firebase descriptor.');
  }

  const config = decodeFirebaseConfigDescriptor(decoded.descriptor);
  if (!config) {
    throw new Error('Remote sync Firebase descriptor is invalid.');
  }

  return config;
}

export function firebaseConnectionsMatch(
  left: SupportedBackendConnection,
  right: SupportedBackendConnection
): boolean {
  const leftConfig = tryFirebaseConfig(left);
  const rightConfig = tryFirebaseConfig(right);
  if (!leftConfig || !rightConfig) return false;

  return (
    leftConfig.firebase.projectId === rightConfig.firebase.projectId &&
    leftConfig.firebase.appId === rightConfig.firebase.appId &&
    endpointsMatch(leftConfig.firestoreEmulator, rightConfig.firestoreEmulator) &&
    endpointsMatch(leftConfig.authEmulator, rightConfig.authEmulator)
  );
}

function decodeJoinFields(value: Record<string, unknown>):
  | {
      ok: true;
      value: Omit<DatasetJoinInvitation, 'supportedBackend' | 'recommendedEventKeys'>;
    }
  | { ok: false; error: string } {
  if (!isNonEmptyString(value.datasetId) || !isNonEmptyString(value.datasetName)) {
    return { ok: false, error: 'Join artifact is missing dataset identity.' };
  }
  if (!isNonEmptyString(value.credentialId) || !isNonEmptyString(value.credentialSecret)) {
    return { ok: false, error: 'Join artifact is missing join credential data.' };
  }

  return {
    ok: true,
    value: {
      datasetId: value.datasetId,
      datasetName: value.datasetName,
      credentialId: value.credentialId,
      credentialSecret: value.credentialSecret,
    },
  };
}

function decodeArtifactBackend(
  value: Record<string, unknown>
): { ok: true; connection: SupportedBackendConnection } | { ok: false; error: string } {
  if (value.protocolVersion === 1 && value.backend === 'firebase' && isRecord(value.firebase)) {
    const legacy = decodeLegacyFirebaseConnection(value);
    return legacy
      ? { ok: true, connection: legacy }
      : { ok: false, error: 'Join artifact is missing Firebase project data.' };
  }

  if (value.protocolVersion === 2 && isRecord(value.supportedBackend)) {
    const decoded = decodeFirebaseBackendConnection(value.supportedBackend);
    return decoded
      ? { ok: true, connection: decoded }
      : { ok: false, error: 'Join artifact backend is not supported.' };
  }

  return { ok: false, error: 'Join artifact protocol version is not supported.' };
}

function decodeLegacyFirebaseConnection(
  value: Record<string, unknown>
): SupportedBackendConnection | null {
  if (!isRecord(value.firebase) || !isNonEmptyString(value.firebase.projectId)) return null;
  if (!hasValidOptionalEndpoint(value, 'firestoreEmulator')) return null;
  if (!hasValidOptionalEndpoint(value, 'authEmulator')) return null;
  const firestoreEmulator = decodeEndpoint(value.firestoreEmulator);
  const authEmulator = decodeEndpoint(value.authEmulator);

  return createFirebaseBackendConnection({
    firebase: compactFirebaseConfig(value.firebase),
    ...(firestoreEmulator === undefined ? {} : { firestoreEmulator }),
    ...(authEmulator === undefined ? {} : { authEmulator }),
  });
}

function decodeFirebaseConfigDescriptor(
  descriptor: Record<string, unknown>
): FirebaseRemoteSyncConfig | null {
  const decodedDescriptor = decodeProviderPayload(descriptor) ?? descriptor;
  if (
    !isRecord(decodedDescriptor.firebase) ||
    !isNonEmptyString(decodedDescriptor.firebase.projectId)
  ) {
    return null;
  }
  if (!hasValidOptionalEndpoint(decodedDescriptor, 'firestoreEmulator')) return null;
  if (!hasValidOptionalEndpoint(decodedDescriptor, 'authEmulator')) return null;
  const firestoreEmulator = decodeEndpoint(decodedDescriptor.firestoreEmulator);
  const authEmulator = decodeEndpoint(decodedDescriptor.authEmulator);

  return {
    firebase: compactFirebaseConfig(decodedDescriptor.firebase),
    ...(firestoreEmulator === undefined ? {} : { firestoreEmulator }),
    ...(authEmulator === undefined ? {} : { authEmulator }),
  };
}

function compactFirebaseConfig(
  value: RemoteSyncFirebaseProjectConfig | Record<string, unknown>
): RemoteSyncFirebaseProjectConfig & { [key: string]: string | undefined } {
  const record = value as Record<string, unknown>;
  return {
    projectId: String(record.projectId),
    ...(isNonEmptyString(record.apiKey) ? { apiKey: record.apiKey } : {}),
    ...(isNonEmptyString(record.authDomain) ? { authDomain: record.authDomain } : {}),
    ...(isNonEmptyString(record.storageBucket) ? { storageBucket: record.storageBucket } : {}),
    ...(isNonEmptyString(record.messagingSenderId)
      ? { messagingSenderId: record.messagingSenderId }
      : {}),
    ...(isNonEmptyString(record.appId) ? { appId: record.appId } : {}),
  };
}

function decodeProviderPayload(
  descriptor: Record<string, unknown>
): Record<string, unknown> | null {
  if (!isNonEmptyString(descriptor.payload) || Object.keys(descriptor).length !== 1) return null;

  try {
    const decoded: unknown = JSON.parse(Base64.decode(descriptor.payload));
    return isRecord(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

function decodeEndpoint(value: unknown): { host: string; port: number } | undefined {
  return isRecord(value) && isNonEmptyString(value.host) && isValidPort(value.port)
    ? { host: value.host, port: value.port }
    : undefined;
}

function hasValidOptionalEndpoint(
  value: Record<string, unknown>,
  key: 'authEmulator' | 'firestoreEmulator'
): boolean {
  return value[key] === undefined || (import.meta.env.DEV && decodeEndpoint(value[key]) !== undefined);
}

function decodeRecommendedEventKeys(value: Record<string, unknown>): string[] | undefined {
  const defaults = value.recommendedDefaults;
  if (!isRecord(defaults)) return undefined;

  if (Array.isArray(defaults.eventKeys)) {
    const eventKeys = defaults.eventKeys.filter(isNonEmptyString);
    return eventKeys.length > 0 ? [...new Set(eventKeys)] : undefined;
  }

  return isNonEmptyString(defaults.scopeKey) ? [defaults.scopeKey] : undefined;
}

function normalizeEventKeys(eventKeys: string[] | undefined): string[] | undefined {
  if (!eventKeys) return undefined;
  const normalized = eventKeys.map(eventKey => eventKey.trim()).filter(Boolean);
  return normalized.length > 0 ? [...new Set(normalized)] : undefined;
}

function parseJsonObject(
  rawArtifact: string,
  label: string
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArtifact);
  } catch {
    return { ok: false, error: `${label} must be valid JSON.` };
  }

  return isRecord(parsed)
    ? { ok: true, value: parsed }
    : { ok: false, error: `${label} must be a JSON object.` };
}

function tryFirebaseConfig(
  connection: SupportedBackendConnection
): FirebaseRemoteSyncConfig | null {
  try {
    return firebaseConfigFromBackendConnection(connection);
  } catch {
    return null;
  }
}

function endpointsMatch(
  left: { host: string; port: number } | undefined,
  right: { host: string; port: number } | undefined
): boolean {
  return left?.host === right?.host && left?.port === right?.port;
}

function isValidPort(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) > 0 && Number(value) <= 65_535;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
