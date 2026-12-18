import {
  MAX_PORTABLE_DATASET_SNAPSHOT_BYTES,
  parsePortableDatasetSnapshotJson,
} from '@/core/sync/portableDatasetSnapshot';
import {
  createRecoveryAgentClient,
  type RecoveryAgentClient,
} from '@/core/sync/recoveryAgentClient';
import type { PortableDatasetSnapshot, PortableDatasetSnapshotSummary } from '@/core/sync/types';
import type { RemoteSyncUtilitiesBinding } from '@/remoteSyncComposition';
import type { ImportedOperatorSnapshot, OperatorSnapshotSummary } from './operatorWorkspaceTypes';
import {
  OPERATOR_SESSION_ENDED_MESSAGE,
  type UtilitiesRecoveryAgentPort,
} from './utilitiesOperatorService';

export function createBrowserUtilitiesRecoveryAgentPort(
  binding: RemoteSyncUtilitiesBinding,
  actor: { actorDeviceId: string; actorDisplayName: string }
): UtilitiesRecoveryAgentPort {
  let connected: { endpoint: string; client: RecoveryAgentClient } | null = null;
  const importedSnapshots = new Map<string, PortableDatasetSnapshot>();
  let emergencyOverride: {
    datasetId: string;
    snapshotId: string;
    token: string;
    expiresAt: number;
  } | null = null;
  let sensitiveGeneration = 0;

  const assertCurrentGeneration = (generation: number): void => {
    if (generation !== sensitiveGeneration) throw new Error(OPERATOR_SESSION_ENDED_MESSAGE);
  };

  const requireClient = (): RecoveryAgentClient => {
    if (!connected) throw new Error('Connect the team-run local Recovery agent first.');
    return connected.client;
  };

  return {
    async connect({ endpoint, bearerToken, nonce }) {
      const generation = sensitiveGeneration;
      const expectedDeploymentFingerprint = await binding.getRecoveryDeploymentFingerprint();
      assertCurrentGeneration(generation);
      const client = createRecoveryAgentClient({
        endpoint,
        bearerToken,
        nonce,
        expectedDeploymentFingerprint,
      });
      const health = await client.getAgentHealth();
      assertCurrentGeneration(generation);
      connected = { endpoint: new URL(endpoint).origin, client };
      return {
        state: 'connected',
        endpoint: connected.endpoint,
        message: `Recovery agent protocol v${health.protocolVersion} is ready.`,
      };
    },

    async getStatus({ endpoint }) {
      const generation = sensitiveGeneration;
      if (!connected || connected.endpoint !== safeOrigin(endpoint)) {
        return {
          state: 'disconnected',
          endpoint: safeOrigin(endpoint),
          message: 'Enter fresh bearer and nonce values to establish this Recovery agent session.',
        };
      }
      const current = connected;
      const health = await current.client.getAgentHealth();
      assertCurrentGeneration(generation);
      return {
        state: 'connected',
        endpoint: current.endpoint,
        message: `Recovery agent protocol v${health.protocolVersion} is ready.`,
      };
    },

    clearSensitiveState() {
      sensitiveGeneration += 1;
      connected = null;
      importedSnapshots.clear();
      emergencyOverride = null;
    },

    async globalResetAndRotate({ datasetId, datasetName }) {
      const generation = sensitiveGeneration;
      const dataset = await binding.getOwnedDataset(datasetId);
      assertCurrentGeneration(generation);
      if (dataset.displayName !== datasetName) {
        throw new Error('The selected Team dataset identity changed before global reset.');
      }
      const reset = await requireClient().resetDatasetForRejoinServerLocal({
        datasetId,
        typedDatasetName: datasetName,
        ...actor,
      });
      assertCurrentGeneration(generation);
      return {
        credentialId: reset.replacementJoinCredential.credentialId,
        createdAt: reset.replacementJoinCredential.createdAt,
        json: binding.serializeJoinArtifact({
          dataset,
          credential: reset.replacementJoinCredential,
        }),
      };
    },

    async createSnapshot({ datasetId, label }) {
      const generation = sensitiveGeneration;
      const snapshot = await requireClient().createPortableDatasetSnapshotServerLocal({
        datasetId,
        snapshotLabel: label,
        ...actor,
      });
      assertCurrentGeneration(generation);
      return toSnapshotSummary(snapshot);
    },

    async listSnapshots({ datasetId }) {
      const generation = sensitiveGeneration;
      const snapshots = await requireClient().listPortableDatasetSnapshotsServerLocal(datasetId);
      assertCurrentGeneration(generation);
      return snapshots.map(toSnapshotSummary);
    },

    async downloadSnapshot({ datasetId, snapshotId }) {
      const generation = sensitiveGeneration;
      const download = await requireClient().downloadPortableDatasetSnapshot(datasetId, snapshotId);
      const json = await download.blob.text();
      assertCurrentGeneration(generation);
      return { fileName: download.fileName, json };
    },

    async inspectSnapshot({ file }): Promise<ImportedOperatorSnapshot> {
      const generation = sensitiveGeneration;
      if (file.size > MAX_PORTABLE_DATASET_SNAPSHOT_BYTES) {
        throw new Error('Portable recovery snapshot files must be 50 MiB or smaller.');
      }
      const snapshot = parsePortableDatasetSnapshotJson(await file.text());
      assertCurrentGeneration(generation);
      importedSnapshots.set(importedSnapshotKey(file.name, snapshot.snapshotId), snapshot);
      emergencyOverride = null;
      return {
        snapshotId: snapshot.snapshotId,
        fileName: file.name,
        datasetId: snapshot.dataset.datasetId,
        datasetName: snapshot.dataset.displayName,
        createdAt: snapshot.createdAt,
        documentCount: snapshot.documents.length,
      };
    },

    async restoreSnapshot({
      datasetId,
      snapshot: summary,
      typedDatasetName,
      reason,
      emergencyOverrideAcknowledged,
    }) {
      const generation = sensitiveGeneration;
      const snapshot = importedSnapshots.get(
        importedSnapshotKey(summary.fileName, summary.snapshotId)
      );
      if (!snapshot) throw new Error('Import and inspect the recovery snapshot again.');
      if (snapshot.dataset.datasetId !== datasetId) {
        throw new Error('The imported snapshot belongs to a different Team dataset.');
      }
      let retainedOverride = emergencyOverride;
      const overrideExpired = retainedOverride !== null && retainedOverride.expiresAt <= Date.now();
      if (overrideExpired) {
        emergencyOverride = null;
        retainedOverride = null;
      }
      if (
        emergencyOverrideAcknowledged &&
        !overrideExpired &&
        (!retainedOverride ||
          retainedOverride.datasetId !== datasetId ||
          retainedOverride.snapshotId !== snapshot.snapshotId)
      ) {
        throw new Error('The Recovery agent has no matching emergency override for this snapshot.');
      }
      // An expired acknowledgment starts a normal safety-snapshot attempt again.
      // If it still fails, the controller receives a fresh warning and must ask
      // for a new acknowledgment; the expired bearer is never replayed.
      const result = await requireClient().restorePortableDatasetSnapshotServerLocal({
        datasetId,
        snapshot,
        warningAccepted: true,
        typedDatasetName,
        reason,
        ...actor,
        ...(emergencyOverrideAcknowledged && retainedOverride
          ? { emergencyOverrideToken: retainedOverride.token }
          : {}),
      });
      assertCurrentGeneration(generation);
      if (result.status === 'confirmation-required') {
        throw new Error('The Recovery agent rejected the typed Team dataset confirmation.');
      }
      if (result.status === 'emergency-override-required') {
        const expiresAt = result.emergencyOverrideExpiresAt;
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          throw new Error('The Recovery agent returned an expired emergency override.');
        }
        emergencyOverride = {
          datasetId,
          snapshotId: snapshot.snapshotId,
          token: result.emergencyOverrideToken,
          expiresAt,
        };
        return {
          status: 'emergency-override-required',
          message: result.safetySnapshotError,
        };
      }
      emergencyOverride = null;
      importedSnapshots.delete(importedSnapshotKey(summary.fileName, summary.snapshotId));
      return { status: 'restored' };
    },
  };
}

function toSnapshotSummary(
  snapshot: PortableDatasetSnapshot | PortableDatasetSnapshotSummary
): OperatorSnapshotSummary {
  return {
    snapshotId: snapshot.snapshotId,
    label: snapshot.snapshotLabel,
    createdAt: snapshot.createdAt,
    documentCount: 'documents' in snapshot ? snapshot.documents.length : snapshot.documentCount,
  };
}

function importedSnapshotKey(fileName: string, snapshotId: string): string {
  return `${fileName}\u0000${snapshotId}`;
}

function safeOrigin(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return value;
  }
}
