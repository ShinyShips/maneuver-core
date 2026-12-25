import type {
  CleanupProvisioningInvitation,
  DatasetCleanupCredential,
  DatasetJoinCredential,
  DatasetOperatorClient,
  JoinedDeviceIdentity,
  ScoutRemoteSyncClient,
  SupportedBackendConnection,
  TeamDataset,
} from '@/core/sync';
import {
  createFirebaseBackendConnection,
  createFirebaseUtilitiesBackend,
  getFirebaseRemoteSyncConfigFromEnv,
  type RemoteSyncFirebaseProjectConfig,
  serializeFirebaseCleanupProvisioningArtifact,
  serializeFirebaseJoinArtifact,
} from '@/core/sync/firebase';
import { firebaseSupportedRemoteSyncBackend } from '@/core/sync/firebase/firebaseSupportedBackend';
import { createPitReportSyncAdapter } from '@/core/db/pitReportSyncAdapter';
import { configurePitReportSyncPort } from '@/core/sync/pitReportSyncPort';
import { configureSupportedRemoteSyncBackend } from '@/core/sync/supportedRemoteSyncBackend';

export interface RemoteSyncOperatorSession {
  uid: string;
  displayName?: string;
  email?: string;
}

export interface RemoteSyncJoinCredentialMetadata {
  credentialId: string;
  createdAt: number;
  expiresAt?: number;
  revokedAt?: number;
}

export interface RemoteSyncUtilitiesBinding {
  connectionLabel: string;
  transportLabel: string;
  authEmulatorEnabled: boolean;
  supportedBackendConnection: SupportedBackendConnection;
  operator: DatasetOperatorClient;
  versions?: ReturnType<typeof createFirebaseUtilitiesBackend>['versions'];
  ownerAccess?: ReturnType<typeof createFirebaseUtilitiesBackend>['ownerAccess'];
  getCurrentSession(): RemoteSyncOperatorSession | null;
  observeSession(listener: (session: RemoteSyncOperatorSession | null) => void): () => void;
  signInWithGoogle(): Promise<RemoteSyncOperatorSession>;
  signInWithEmailPassword(email: string, password: string): Promise<RemoteSyncOperatorSession>;
  createEmulatorOperator(email: string, password: string): Promise<RemoteSyncOperatorSession>;
  signOut(): Promise<void>;
  listOwnedDatasets(): Promise<TeamDataset[]>;
  getOwnedDataset(datasetId: string): Promise<TeamDataset>;
  listJoinedDevices(datasetId: string): Promise<JoinedDeviceIdentity[]>;
  listJoinCredentialMetadata(datasetId: string): Promise<RemoteSyncJoinCredentialMetadata[]>;
  getOwnerInvite(
    datasetId: string
  ): Promise<{ credential: DatasetJoinCredential; recommendedEventKeys: string[] } | null>;
  createScoutClient(connection: SupportedBackendConnection): ScoutRemoteSyncClient;
  decodeCleanupProvisioningArtifact(
    rawArtifact: string
  ): { ok: true; artifact: CleanupProvisioningInvitation } | { ok: false; error: string };
  connectionsMatch(left: SupportedBackendConnection, right: SupportedBackendConnection): boolean;
  serializeJoinArtifact(input: {
    dataset: TeamDataset;
    credential: DatasetJoinCredential;
    recommendedEventKeys?: string[];
  }): string;
  serializeCleanupProvisioningArtifact(input: {
    dataset: TeamDataset;
    credential: DatasetCleanupCredential;
    provisionedDeviceId: string;
  }): string;
}

export function configureRemoteSyncComposition(): void {
  configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);
  configurePitReportSyncPort(createPitReportSyncAdapter());
}

export function createRemoteSyncUtilitiesBinding(
  project?: RemoteSyncFirebaseProjectConfig
): RemoteSyncUtilitiesBinding | null {
  const config = project ? { firebase: project } : getFirebaseRemoteSyncConfigFromEnv();
  if (!config) return null;

  const utilitiesBackend = createFirebaseUtilitiesBackend(config);
  const supportedBackendConnection = createFirebaseBackendConnection(config);

  return {
    connectionLabel: config.firebase.projectId,
    transportLabel: config.firestoreEmulator
      ? `${config.firestoreEmulator.host}:${config.firestoreEmulator.port}`
      : 'Hosted',
    authEmulatorEnabled: config.authEmulator !== undefined,
    supportedBackendConnection,
    operator: utilitiesBackend.operator,
    versions: utilitiesBackend.versions,
    ownerAccess: utilitiesBackend.ownerAccess,
    getCurrentSession: () => utilitiesBackend.getCurrentSession(),
    observeSession: listener => utilitiesBackend.observeSession(listener),
    signInWithGoogle: () => utilitiesBackend.signInWithGoogle(),
    signInWithEmailPassword: (email, password) =>
      utilitiesBackend.signInWithEmailPassword(email, password),
    createEmulatorOperator: (email, password) =>
      utilitiesBackend.createEmulatorOperator(email, password),
    signOut: () => utilitiesBackend.signOut(),
    listOwnedDatasets: () => utilitiesBackend.listOwnedDatasets(),
    getOwnedDataset: datasetId => utilitiesBackend.getOwnedDataset(datasetId),
    listJoinedDevices: datasetId => utilitiesBackend.listJoinedDevices(datasetId),
    getOwnerInvite: datasetId => utilitiesBackend.getOwnerInvite(datasetId),
    listJoinCredentialMetadata: datasetId => utilitiesBackend.listJoinCredentialMetadata(datasetId),
    createScoutClient: connection =>
      firebaseSupportedRemoteSyncBackend.createScoutClient(connection),
    decodeCleanupProvisioningArtifact: rawArtifact =>
      firebaseSupportedRemoteSyncBackend.decodeCleanupProvisioningArtifact(rawArtifact),
    connectionsMatch: (left, right) =>
      firebaseSupportedRemoteSyncBackend.connectionsMatch(left, right),
    serializeJoinArtifact: input => serializeFirebaseJoinArtifact({ ...input, config }),
    serializeCleanupProvisioningArtifact: input =>
      serializeFirebaseCleanupProvisioningArtifact({ ...input, config }),
  };
}
