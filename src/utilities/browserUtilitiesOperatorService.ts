import { OPERATOR_SESSION_ENDED_MESSAGE } from './utilitiesOperatorService';
import type { CleanupProvisioningInvitation } from '@/core/sync/supportedRemoteSyncBackend';
import type {
  DatasetJoinCredential,
  DatasetCleanupCredential,
  RejoinRecoveryDecision,
  ScoutRemoteSyncClient,
  TeamDataset,
} from '@/core/sync/types';
import type { RemoteSyncUtilitiesBinding } from '@/remoteSyncComposition';
import type {
  ActiveTeamDatasetSummary,
  OperatorCleanupAuthorityState,
  OperatorCleanupProvisioningArtifact,
  OperatorDatasetHealth,
  OperatorJoinedDevice,
  OperatorJoinArtifact,
  OperatorRecoveryDecision,
  OperatorRejoinBatchSummary,
  OperatorRejoinPreview,
  OwnedTeamDatasetSummary,
} from './operatorWorkspaceTypes';
import type { CreatedOperatorDataset, UtilitiesOperatorService } from './utilitiesOperatorService';

interface CleanupSession {
  client: ScoutRemoteSyncClient;
  invitation: Omit<CleanupProvisioningInvitation, 'cleanupCredentialSecret'>;
  deviceDisplayName: string;
  expiresAt: number;
  lifecycle: 'ready' | 'disconnecting' | 'disconnect-failed';
  failureMessage?: string;
}

interface PendingDatasetBootstrap {
  credentialGeneration: number;
  dataset?: TeamDataset;
  joinCredential?: DatasetJoinCredential;
  cleanupCredential?: DatasetCleanupCredential;
  promise?: Promise<CreatedOperatorDataset>;
}

const CLEANUP_CREDENTIAL_LIFETIME_MS = 15 * 60_000;
const CLEANUP_CREDENTIAL_REFRESH_WINDOW_MS = 60_000;

export function createBrowserUtilitiesOperatorService(
  binding: RemoteSyncUtilitiesBinding,
  operatorDeviceId: string
): UtilitiesOperatorService {
  const datasets = new Map<string, TeamDataset>();
  const importRequests = new WeakMap<object, string>();
  const pendingDatasetBootstraps = new Map<string, PendingDatasetBootstrap>();
  const cleanupCredentials = new Map<
    string,
    Awaited<ReturnType<typeof binding.operator.createCleanupCredential>>
  >();
  let owner: { datasetId: string; uid: string } | undefined;
  const currentOwner = (datasetId?: string) =>
    owner && owner.datasetId === datasetId && owner.uid === binding.getCurrentSession()?.uid
      ? binding.ownerAccess
      : undefined;
  let cleanupSession: CleanupSession | null = null;
  let cleanupDisconnect: { session: CleanupSession; promise: Promise<void> } | null = null;
  let sensitiveGeneration = 0;
  const pendingCleanupProvisions = new Set<Promise<OperatorCleanupAuthorityState>>();

  const assertCurrentGeneration = (generation: number): void => {
    if (generation !== sensitiveGeneration) throw new Error(OPERATOR_SESSION_ENDED_MESSAGE);
  };

  const readDataset = async (datasetId: string, generation: number): Promise<TeamDataset> => {
    const cached = datasets.get(datasetId);
    if (cached) return cached;
    const dataset = await binding.getOwnedDataset(datasetId);
    assertCurrentGeneration(generation);
    datasets.set(datasetId, dataset);
    return dataset;
  };

  const requireCleanupSession = (datasetId: string) => {
    const access = currentOwner(datasetId);
    if (access)
      return { client: access.client, invitation: { provisionedDeviceId: access.actorId } };
    if (cleanupSession && cleanupSession.expiresAt <= Date.now()) {
      cleanupSession = null;
    }
    if (
      !cleanupSession ||
      cleanupSession.invitation.datasetId !== datasetId ||
      cleanupSession.lifecycle !== 'ready'
    ) {
      if (cleanupSession?.lifecycle === 'disconnect-failed') {
        throw new Error(
          'Cleanup authority is unavailable until the failed disconnect is retried successfully.'
        );
      }
      throw new Error(
        'This action requires a device-targeted Cleanup artifact provisioned in the same-origin joined scout session.'
      );
    }
    return cleanupSession;
  };

  const disconnectCleanupAuthority = async (): Promise<void> => {
    const current = cleanupSession;
    if (!current) return;
    if (current.expiresAt <= Date.now()) {
      if (cleanupSession === current) cleanupSession = null;
      return;
    }
    if (cleanupDisconnect?.session === current) return cleanupDisconnect.promise;

    current.lifecycle = 'disconnecting';
    delete current.failureMessage;
    const promise = (async () => {
      await current.client.deprovisionCleanupAuthority({
        datasetId: current.invitation.datasetId,
        deviceId: current.invitation.provisionedDeviceId,
      });
      if (cleanupSession === current) cleanupSession = null;
    })().catch(error => {
      if (cleanupSession === current) {
        current.lifecycle = 'disconnect-failed';
        current.failureMessage = cleanupDisconnectFailureMessage(error, current.expiresAt);
      }
      throw error;
    });
    cleanupDisconnect = { session: current, promise };
    try {
      await promise;
    } finally {
      if (cleanupDisconnect?.promise === promise) cleanupDisconnect = null;
    }
  };

  const provisionCleanupAuthority: UtilitiesOperatorService['provisionCleanupAuthority'] =
    input => {
      const generation = sensitiveGeneration;
      const operation = (async (): Promise<OperatorCleanupAuthorityState> => {
        const decoded = binding.decodeCleanupProvisioningArtifact(input.artifactJson);
        if (!decoded.ok) throw new Error(decoded.error);
        const invitation = decoded.artifact;
        if (
          !binding.connectionsMatch(invitation.supportedBackend, binding.supportedBackendConnection)
        ) {
          throw new Error(
            'The cleanup provisioning artifact belongs to a different supported backend deployment.'
          );
        }
        const expiresAt = requireUtilitiesCleanupExpiry(invitation.cleanupCredentialExpiresAt);

        await disconnectCleanupAuthority();
        assertCurrentGeneration(generation);
        const client = binding.createScoutClient(invitation.supportedBackend);
        const overview = await client.getJoinedDatasetOverview({
          datasetId: invitation.datasetId,
          deviceId: invitation.provisionedDeviceId,
        });
        assertCurrentGeneration(generation);
        const device = overview.joinedDevices.find(
          candidate => candidate.deviceId === invitation.provisionedDeviceId
        );
        if (!device) {
          throw new Error(
            'The cleanup artifact target is not joined in this browser scout session.'
          );
        }
        await client.provisionCleanupAuthority({
          datasetId: invitation.datasetId,
          deviceId: invitation.provisionedDeviceId,
          credentialId: invitation.cleanupCredentialId,
          credentialSecret: invitation.cleanupCredentialSecret,
          credentialExpiresAt: expiresAt,
        });
        const provisionedSession: CleanupSession = {
          client,
          invitation: omitCleanupSecret(invitation),
          deviceDisplayName: device.displayName,
          expiresAt,
          lifecycle: 'ready',
        };
        if (generation !== sensitiveGeneration) {
          try {
            await client.deprovisionCleanupAuthority({
              datasetId: invitation.datasetId,
              deviceId: invitation.provisionedDeviceId,
            });
          } catch (error) {
            provisionedSession.lifecycle = 'disconnect-failed';
            provisionedSession.failureMessage = cleanupDisconnectFailureMessage(error, expiresAt);
            if (!cleanupSession) cleanupSession = provisionedSession;
          }
          throw new Error(OPERATOR_SESSION_ENDED_MESSAGE);
        }
        cleanupSession = provisionedSession;
        return toCleanupAuthorityState(provisionedSession);
      })();
      pendingCleanupProvisions.add(operation);
      void operation.then(
        () => pendingCleanupProvisions.delete(operation),
        () => pendingCleanupProvisions.delete(operation)
      );
      return operation;
    };

  return {
    async createDataset(input): Promise<CreatedOperatorDataset> {
      const generation = sensitiveGeneration;
      const versions = binding.versions;
      if (input.backup && !versions)
        throw new Error('This connection cannot create a space from backup.');
      if (input.backup && !importRequests.has(input.backup))
        importRequests.set(input.backup, crypto.randomUUID());
      const requestKey = JSON.stringify([
        input.resumeImportId,
        input.backup ? importRequests.get(input.backup) : null,
        input.displayName,
        input.operatorDeviceId,
        input.teamNumber,
        input.season,
        input.recommendedEventKeys,
      ]);
      const attempt: PendingDatasetBootstrap = pendingDatasetBootstraps.get(requestKey) ?? {
        credentialGeneration: 0,
      };
      pendingDatasetBootstraps.set(requestKey, attempt);
      if (attempt.promise) return attempt.promise;
      const credentialGeneration = attempt.credentialGeneration;
      const assertCurrentAttempt = (): void => {
        assertCurrentGeneration(generation);
        if (attempt.credentialGeneration !== credentialGeneration) {
          throw new Error(
            'Dataset access was reset before bootstrap completed. Retry to create current credentials.'
          );
        }
      };
      const complete = async (): Promise<CreatedOperatorDataset> => {
        const dataset =
          attempt.dataset ??
          (input.backup && versions
            ? await versions.createFromBackup(
                input.backup,
                input.operatorDeviceId,
                input.resumeImportId
              )
            : await binding.operator.createDataset({
                displayName: input.displayName,
                operatorDeviceId: input.operatorDeviceId,
                ...(input.teamNumber === undefined ? {} : { teamNumber: input.teamNumber }),
                ...(input.season === undefined ? {} : { season: input.season }),
              }));
        assertCurrentAttempt();
        // A retry may follow a committed invitation whose response was lost.
        if (input.backup && attempt.dataset && !attempt.joinCredential) {
          const invite = await binding.getOwnerInvite(dataset.datasetId);
          assertCurrentAttempt();
          if (invite) attempt.joinCredential = invite.credential;
        }
        attempt.dataset = dataset;
        datasets.set(dataset.datasetId, dataset);
        const credential =
          attempt.joinCredential ??
          (await binding.operator.createJoinCredential({
            ownerInvite: { recommendedEventKeys: input.recommendedEventKeys },
            datasetId: dataset.datasetId,
            operatorDeviceId: input.operatorDeviceId,
          }));
        assertCurrentAttempt();
        attempt.joinCredential = credential;
        if (!binding.ownerAccess) {
          const cleanupCredential =
            attempt.cleanupCredential?.expiresAt !== undefined &&
            attempt.cleanupCredential.expiresAt > Date.now() + CLEANUP_CREDENTIAL_REFRESH_WINDOW_MS
              ? attempt.cleanupCredential
              : await binding.operator.createCleanupCredential({
                  datasetId: dataset.datasetId,
                  operatorDeviceId: input.operatorDeviceId,
                  expiresAt: nextCleanupCredentialExpiry(),
                });
          assertCurrentAttempt();
          attempt.cleanupCredential = cleanupCredential;
          cleanupCredentials.set(dataset.datasetId, cleanupCredential);
        }
        const joinArtifact: OperatorJoinArtifact = {
          credentialId: credential.credentialId,
          createdAt: credential.createdAt,
          json: binding.serializeJoinArtifact({
            dataset,
            credential,
            recommendedEventKeys: input.recommendedEventKeys,
          }),
        };
        datasets.set(dataset.datasetId, dataset);

        pendingDatasetBootstraps.delete(requestKey);
        return { dataset: toActiveDataset(dataset), joinArtifact };
      };
      const promise = Promise.resolve()
        .then(complete)
        .finally(() => {
          if (attempt.promise === promise) attempt.promise = undefined;
        });
      attempt.promise = promise;
      return promise;
    },

    async listOwnedDatasets(): Promise<OwnedTeamDatasetSummary[]> {
      const generation = sensitiveGeneration;
      const owned = await binding.listOwnedDatasets();
      assertCurrentGeneration(generation);
      owned.forEach(dataset => datasets.set(dataset.datasetId, dataset));
      return owned.map(toOwnedDataset);
    },

    async openDataset({ datasetId }) {
      const generation = sensitiveGeneration;
      const uid = binding.getCurrentSession()?.uid;
      const [dataset, devices, grants] = await Promise.all([
        readDataset(datasetId, generation),
        binding.listJoinedDevices(datasetId),
        binding.ownerAccess?.list(datasetId),
      ]);
      assertCurrentGeneration(generation);
      if (binding.ownerAccess && uid && uid === binding.getCurrentSession()?.uid)
        owner = { datasetId, uid };
      return {
        dataset: toActiveDataset(dataset),
        joinedDevices: devices
          .filter(device => device.revokedAt === undefined)
          .map(device => ({
            ...toOperatorDevice(device),
            management: grants?.get(device.deviceId),
          })),
      };
    },

    async getDatasetHealth({ datasetId }): Promise<OperatorDatasetHealth> {
      const health = await binding.operator.getDatasetHealth(datasetId);
      return {
        state: 'available',
        documentCount: health.documentCount,
        joinedDeviceCount: health.deviceCount,
        currentCursor: health.currentCursor,
        checkedAt: health.checkedAt,
      };
    },

    async serializeCurrentJoinArtifact({ datasetId }) {
      const generation = sensitiveGeneration;
      const uid = binding.getCurrentSession()?.uid;
      if (!uid) return null;
      const invite = await binding.getOwnerInvite(datasetId);
      assertCurrentGeneration(generation);
      if (!invite || binding.getCurrentSession()?.uid !== uid) return null;
      const dataset = await readDataset(datasetId, generation);
      return {
        credentialId: invite.credential.credentialId,
        createdAt: invite.credential.createdAt,
        json: binding.serializeJoinArtifact({ dataset, ...invite }),
      };
    },

    async rotateJoinCredential({ datasetId }) {
      const generation = sensitiveGeneration;
      const [dataset, metadata] = await Promise.all([
        readDataset(datasetId, generation),
        binding.listJoinCredentialMetadata(datasetId),
      ]);
      assertCurrentGeneration(generation);
      const active = metadata.filter(credential => credential.revokedAt === undefined);
      if (active.length > 1) {
        throw new Error(
          `Join access issuance requires at most one unrevoked credential; found ${active.length}.`
        );
      }
      const replacement = active[0]
        ? await binding.operator.rotateJoinCredential({
            datasetId,
            operatorDeviceId,
            previousCredentialId: active[0].credentialId,
            ownerInvite: {},
          })
        : await binding.operator.createJoinCredential({
            datasetId,
            operatorDeviceId,
            ownerInvite: {},
          });
      assertCurrentGeneration(generation);
      const artifact: OperatorJoinArtifact = {
        credentialId: replacement.credentialId,
        createdAt: replacement.createdAt,
        json: binding.serializeJoinArtifact({ dataset, credential: replacement }),
      };
      return artifact;
    },

    disconnectEveryone: binding.ownerAccess
      ? async ({ datasetId, confirmation }) => {
          const generation = sensitiveGeneration;
          const access = currentOwner(datasetId);
          if (!access) throw new Error('Sign in as the owner and reopen this team space.');
          const dataset = await readDataset(datasetId, generation);
          if (dataset.displayName !== confirmation)
            throw new Error('Enter the exact team space name to disconnect everyone.');
          const { credential, recommendedEventKeys } = await access.disconnectEveryone(
            datasetId,
            confirmation
          );
          assertCurrentGeneration(generation);
          if (!currentOwner(datasetId))
            throw new Error('Reopen this team space to see the current invite.');
          return {
            credentialId: credential.credentialId,
            createdAt: credential.createdAt,
            json: binding.serializeJoinArtifact({ dataset, credential, recommendedEventKeys }),
          };
        }
      : undefined,

    setDeviceAccess: binding.ownerAccess
      ? async ({ datasetId, deviceId, enabled, expiresAt }) => {
          const access = currentOwner(datasetId);
          if (!access) throw new Error('Sign in as the owner and reopen this team space.');
          await access.set(datasetId, deviceId, enabled, expiresAt);
        }
      : undefined,

    getCleanupAuthorityState(): OperatorCleanupAuthorityState {
      const access = currentOwner(owner?.datasetId);
      if (owner && access)
        return {
          state: 'ready',
          datasetId: owner.datasetId,
          deviceId: access.actorId,
          deviceDisplayName: 'Team owner',
        };
      if (!cleanupSession) return { state: 'unprovisioned' };
      if (cleanupSession.expiresAt <= Date.now()) {
        cleanupSession = null;
        return {
          state: 'unprovisioned',
          message: 'Cleanup authority expired and must be provisioned again.',
        };
      }
      return toCleanupAuthorityState(cleanupSession);
    },

    async createCleanupProvisioningArtifact({
      datasetId,
      deviceId,
    }): Promise<OperatorCleanupProvisioningArtifact> {
      const generation = sensitiveGeneration;
      const [dataset, devices] = await Promise.all([
        readDataset(datasetId, generation),
        binding.listJoinedDevices(datasetId),
      ]);
      assertCurrentGeneration(generation);
      const target = devices.find(
        device => device.deviceId === deviceId && device.revokedAt === undefined
      );
      if (!target) throw new Error('Cleanup artifacts can target only an active joined device.');
      const cachedCredential = cleanupCredentials.get(datasetId);
      const credential =
        cachedCredential?.expiresAt !== undefined &&
        cachedCredential.expiresAt > Date.now() + CLEANUP_CREDENTIAL_REFRESH_WINDOW_MS
          ? cachedCredential
          : await binding.operator.createCleanupCredential({
              datasetId,
              operatorDeviceId,
              expiresAt: nextCleanupCredentialExpiry(),
            });
      assertCurrentGeneration(generation);
      cleanupCredentials.set(datasetId, credential);
      return {
        credentialId: credential.credentialId,
        provisionedDeviceId: deviceId,
        createdAt: credential.createdAt,
        json: binding.serializeCleanupProvisioningArtifact({
          dataset,
          credential,
          provisionedDeviceId: deviceId,
        }),
      };
    },

    provisionCleanupAuthority,

    disconnectCleanupAuthority,

    acknowledgeGlobalReset({ datasetId }) {
      for (const attempt of pendingDatasetBootstraps.values()) {
        if (attempt.dataset?.datasetId !== datasetId) continue;
        attempt.credentialGeneration += 1;
        delete attempt.joinCredential;
        delete attempt.cleanupCredential;
        delete attempt.promise;
      }
      cleanupCredentials.delete(datasetId);
      if (cleanupSession?.invitation.datasetId === datasetId) cleanupSession = null;
    },

    async clearSensitiveState() {
      owner = undefined;
      sensitiveGeneration += 1;
      pendingDatasetBootstraps.clear();
      datasets.clear();
      cleanupCredentials.clear();
      await Promise.allSettled([...pendingCleanupProvisions]);
      await disconnectCleanupAuthority();
    },

    listCleanupRecords: binding.ownerAccess?.client.listCleanupRecords
      ? async datasetId => {
          const list = currentOwner(datasetId)?.client.listCleanupRecords;
          if (!list) throw new Error('Open this space as the owner to browse records.');
          return list(datasetId);
        }
      : undefined,
    async cleanupCanonicalDocuments({ datasetId, targets, reason }) {
      const session = requireCleanupSession(datasetId);
      if (targets.length === 0 || targets.length > 5) {
        throw new Error('Cleanup-capable device actions require between 1 and 5 targets.');
      }
      await session.client.cleanupCanonicalDocuments({
        datasetId,
        deviceId: session.invitation.provisionedDeviceId,
        targets,
        reason,
      });
    },

    async revokeJoinedDevice({ datasetId, deviceId }) {
      const session = requireCleanupSession(datasetId);
      await session.client.revokeJoinedDevice({
        datasetId,
        actorDeviceId: session.invitation.provisionedDeviceId,
        targetDeviceId: deviceId,
      });
      if (deviceId === session.invitation.provisionedDeviceId) cleanupSession = null;
    },

    async listRejoinBatches({ datasetId }): Promise<OperatorRejoinBatchSummary[]> {
      const session = requireCleanupSession(datasetId);
      const [batches, devices] = await Promise.all([
        session.client.listRejoinRecoveryBatches({
          datasetId,
          deviceId: session.invitation.provisionedDeviceId,
        }),
        binding.listJoinedDevices(datasetId),
      ]);
      const names = new Map(devices.map(device => [device.deviceId, device.displayName]));
      return batches.map(batch => ({
        batchId: batch.batchId,
        submittedAt: batch.submittedAt,
        submittedByDisplayName: names.get(batch.submittedByDeviceId) ?? batch.submittedByDeviceId,
        entryCount: batch.entries.length,
        status: batch.status,
      }));
    },

    async previewRejoinBatch({ datasetId, batchId }): Promise<OperatorRejoinPreview> {
      const session = requireCleanupSession(datasetId);
      const [preview, devices] = await Promise.all([
        session.client.previewRejoinRecoveryBatch({
          datasetId,
          deviceId: session.invitation.provisionedDeviceId,
          batchId,
        }),
        binding.listJoinedDevices(datasetId),
      ]);
      const names = new Map(devices.map(device => [device.deviceId, device.displayName]));
      return {
        batchId: preview.batch.batchId,
        submittedByDisplayName:
          names.get(preview.batch.submittedByDeviceId) ?? preview.batch.submittedByDeviceId,
        revokedDeviceDisplayName:
          names.get(preview.batch.revokedDeviceId) ?? preview.batch.revokedDeviceId,
        entries: preview.entries.map(entry => ({
          entryId: entry.entry.entryId,
          documentId: entry.entry.document.documentId,
          documentType: entry.entry.document.documentType,
          entryStatus: entry.entry.status,
          previewStatus: entry.previewStatus,
          ...(entry.conflictReason === undefined ? {} : { conflictReason: entry.conflictReason }),
          ...(entry.canonicalDocument === undefined
            ? {}
            : { canonicalPayload: entry.canonicalDocument.payload }),
          submittedPayload: entry.entry.document.payload,
        })),
      };
    },

    async reviewRejoinEntries({ datasetId, batchId, decisions }) {
      const session = requireCleanupSession(datasetId);
      if (decisions.length === 0 || decisions.length > 5) {
        throw new Error('Select between 1 and 5 recovery entries per review.');
      }
      await session.client.reviewRejoinRecoveryBatch({
        datasetId,
        deviceId: session.invitation.provisionedDeviceId,
        batchId,
        decisions: decisions.map(toProtocolRecoveryDecision),
      });
    },

    async reconsiderHeldRejoinEntry({ datasetId, batchId, entryId }) {
      const session = requireCleanupSession(datasetId);
      await session.client.reconsiderRejectedRejoinEntries({
        datasetId,
        deviceId: session.invitation.provisionedDeviceId,
        batchId,
        entryIds: [entryId],
      });
    },
  };
}

function omitCleanupSecret(
  invitation: CleanupProvisioningInvitation
): Omit<CleanupProvisioningInvitation, 'cleanupCredentialSecret'> {
  const { cleanupCredentialSecret, ...safe } = invitation;
  void cleanupCredentialSecret;
  return safe;
}

function nextCleanupCredentialExpiry(): number {
  return Date.now() + CLEANUP_CREDENTIAL_LIFETIME_MS;
}

function requireUtilitiesCleanupExpiry(value: number | undefined): number {
  const now = Date.now();
  if (value === undefined) {
    throw new Error('Utilities Cleanup provisioning artifacts require a finite expiration.');
  }
  if (!Number.isFinite(value) || value <= now) {
    throw new Error('The Cleanup provisioning artifact has expired.');
  }
  if (value > now + CLEANUP_CREDENTIAL_LIFETIME_MS) {
    throw new Error('The Cleanup provisioning artifact exceeds the Utilities lifetime limit.');
  }
  return value;
}

function toCleanupAuthorityState(session: CleanupSession): OperatorCleanupAuthorityState {
  return {
    state: session.lifecycle,
    datasetId: session.invitation.datasetId,
    deviceId: session.invitation.provisionedDeviceId,
    deviceDisplayName: session.deviceDisplayName,
    expiresAt: session.expiresAt,
    ...(session.failureMessage === undefined ? {} : { message: session.failureMessage }),
  };
}

function cleanupDisconnectFailureMessage(error: unknown, expiresAt: number): string {
  const detail = error instanceof Error ? error.message : 'Remote deprovisioning failed.';
  return `${detail} Retry disconnecting this Cleanup authority. It expires at ${new Date(
    expiresAt
  ).toLocaleString()}.`;
}

function toOwnedDataset(dataset: TeamDataset): OwnedTeamDatasetSummary {
  return {
    datasetId: dataset.datasetId,
    displayName: dataset.displayName,
    ...(dataset.teamNumber === undefined ? {} : { teamNumber: dataset.teamNumber }),
    ...(dataset.season === undefined ? {} : { season: dataset.season }),
  };
}

function toActiveDataset(dataset: TeamDataset): ActiveTeamDatasetSummary {
  return { datasetId: dataset.datasetId, displayName: dataset.displayName };
}

function toOperatorDevice(device: {
  deviceId: string;
  displayName: string;
  joinedAt?: number;
}): OperatorJoinedDevice {
  return {
    deviceId: device.deviceId,
    displayName: device.displayName,
    ...(device.joinedAt === undefined ? {} : { joinedAt: device.joinedAt }),
  };
}

function toProtocolRecoveryDecision(decision: OperatorRecoveryDecision): RejoinRecoveryDecision {
  if (decision.action === 'hold') return { entryId: decision.entryId, action: 'reject' };
  if (!decision.resolution) {
    throw new Error('Approved rejoin entries require an explicit merge resolution.');
  }
  return {
    entryId: decision.entryId,
    action: 'approve',
    resolution: decision.resolution,
  };
}

export { createBrowserUtilitiesRecoveryAgentPort } from './browserUtilitiesRecoveryAgentPort';
