import { useCallback, useMemo, useState } from 'react';
import type {
  ActiveTeamDatasetSummary,
  OperatorSnapshotRecoveryState,
  OperatorDatasetWorkspaceActions,
} from './operatorWorkspaceTypes';
import type {
  OperatorBrowserEffects,
  UtilitiesRecoveryAgentPort,
} from './utilitiesOperatorService';

export type { OperatorSnapshotRecoveryState } from './operatorWorkspaceTypes';

type RecoveryActions = Pick<
  OperatorDatasetWorkspaceActions,
  | 'onRecoveryAgentEndpointChange'
  | 'onRecoveryAgentTokenChange'
  | 'onRecoveryAgentNonceChange'
  | 'onConnectRecoveryAgent'
  | 'onRefreshRecoveryAgentStatus'
  | 'onRefreshSnapshots'
  | 'onSnapshotLabelChange'
  | 'onCreateSnapshot'
  | 'onDownloadSnapshot'
  | 'onImportSnapshot'
  | 'onRestoreConfirmationChange'
  | 'onRestoreReasonChange'
  | 'onEmergencyRestoreAcknowledgedChange'
  | 'onRestoreImportedSnapshot'
>;

function initialRecoveryState(): OperatorSnapshotRecoveryState {
  return {
    recoveryAgent: { state: 'disconnected' },
    recoveryAgentEndpoint: '',
    recoveryAgentToken: '',
    recoveryAgentNonce: '',
    snapshotLabel: '',
    snapshots: [],
    importedSnapshot: null,
    restoreConfirmation: '',
    restoreReason: '',
    emergencyRestoreRequired: false,
    emergencyRestoreAcknowledged: false,
  };
}

export function useOperatorSnapshotRecoveryController({
  activeDataset,
  recoveryPort,
  browserEffects,
  runAction,
  onRestored,
}: {
  activeDataset: ActiveTeamDatasetSummary | null;
  recoveryPort: UtilitiesRecoveryAgentPort;
  browserEffects: OperatorBrowserEffects;
  runAction(action: string, operation: () => Promise<string>): Promise<void>;
  onRestored(datasetId: string): Promise<boolean>;
}) {
  const [state, setState] = useState(initialRecoveryState);

  const selectDataset = useCallback(
    async (datasetId: string) => {
      const snapshots =
        state.recoveryAgent.state === 'connected'
          ? await recoveryPort.listSnapshots({ datasetId })
          : [];
      setState(current => ({
        ...initialRecoveryState(),
        recoveryAgent: current.recoveryAgent,
        recoveryAgentEndpoint: current.recoveryAgentEndpoint,
        snapshots,
      }));
    },
    [recoveryPort, state.recoveryAgent.state]
  );

  const connectRecoveryAgent = useCallback(async () => {
    await runAction('connect-recovery-agent', async () => {
      const endpoint = state.recoveryAgentEndpoint.trim();
      const bearerToken = state.recoveryAgentToken;
      const nonce = state.recoveryAgentNonce;
      if (!endpoint || !bearerToken.trim() || !nonce.trim()) {
        throw new Error('Enter the local recovery-agent endpoint, bearer token, and nonce.');
      }
      try {
        const recoveryAgent = sanitizeRecoveryAgentStatus(
          await recoveryPort.connect({ endpoint, bearerToken, nonce }),
          [bearerToken, nonce]
        );
        const snapshots = activeDataset
          ? await recoveryPort.listSnapshots({ datasetId: activeDataset.datasetId })
          : [];
        setState(current => ({
          ...current,
          recoveryAgent,
          snapshots,
          recoveryAgentEndpoint: endpoint,
          recoveryAgentToken: '',
          recoveryAgentNonce: '',
        }));
        return 'Connected to the team-run local recovery agent.';
      } catch (error) {
        throw new Error(
          redactSecrets(errorMessage(error, 'The local recovery agent connection failed.'), [
            bearerToken,
            nonce,
          ])
        );
      } finally {
        setState(current => ({
          ...current,
          recoveryAgentToken: '',
          recoveryAgentNonce: '',
        }));
      }
    });
  }, [activeDataset, recoveryPort, runAction, state]);

  const refreshRecoveryAgentStatus = useCallback(async () => {
    await runAction('refresh-recovery-agent', async () => {
      const endpoint = state.recoveryAgentEndpoint.trim();
      if (!endpoint) throw new Error('Enter the local recovery-agent endpoint first.');
      const recoveryAgent = await recoveryPort.getStatus({ endpoint });
      setState(current => ({ ...current, recoveryAgent }));
      return `Local recovery agent is ${recoveryAgent.state}.`;
    });
  }, [recoveryPort, runAction, state]);

  const createSnapshot = useCallback(async () => {
    await runAction('create-snapshot', async () => {
      const dataset = requireDataset(activeDataset);
      requireConnectedRecoveryAgent(state);
      const label = state.snapshotLabel.trim();
      if (!label) throw new Error('Enter an operator-visible snapshot label.');
      await recoveryPort.createSnapshot({ datasetId: dataset.datasetId, label });
      const snapshots = await recoveryPort.listSnapshots({ datasetId: dataset.datasetId });
      setState(current => ({
        ...current,
        snapshotLabel: '',
        snapshots,
      }));
      return `Created recovery snapshot "${label}".`;
    });
  }, [activeDataset, recoveryPort, runAction, state]);

  const refreshSnapshots = useCallback(async () => {
    await runAction('refresh-snapshots', async () => {
      const dataset = requireDataset(activeDataset);
      requireConnectedRecoveryAgent(state);
      const snapshots = await recoveryPort.listSnapshots({ datasetId: dataset.datasetId });
      setState(current => ({ ...current, snapshots }));
      return `Refreshed recovery snapshots for ${dataset.displayName}.`;
    });
  }, [activeDataset, recoveryPort, runAction, state]);

  const downloadSnapshot = useCallback(
    async (snapshotId: string) => {
      await runAction('download-snapshot', async () => {
        const dataset = requireDataset(activeDataset);
        requireConnectedRecoveryAgent(state);
        const download = await recoveryPort.downloadSnapshot({
          datasetId: dataset.datasetId,
          snapshotId,
        });
        browserEffects.downloadText({
          fileName: download.fileName,
          text: download.json,
          mediaType: 'application/json',
        });
        return 'Recovery snapshot downloaded.';
      });
    },
    [activeDataset, browserEffects, recoveryPort, runAction, state]
  );

  const importSnapshot = useCallback(
    async (file: File) => {
      await runAction('inspect-snapshot', async () => {
        requireConnectedRecoveryAgent(state);
        const importedSnapshot = await recoveryPort.inspectSnapshot({ file });
        setState(current => ({
          ...current,
          importedSnapshot,
          restoreConfirmation: '',
          restoreReason: '',
          emergencyRestoreRequired: false,
          emergencyRestoreAcknowledged: false,
          emergencyRestoreFailureMessage: undefined,
        }));
        return `Inspected recovery snapshot ${importedSnapshot.snapshotId}.`;
      });
    },
    [recoveryPort, runAction, state]
  );

  const restoreImportedSnapshot = useCallback(async () => {
    await runAction('restore-snapshot', async () => {
      requireConnectedRecoveryAgent(state);
      const snapshot = state.importedSnapshot;
      if (!snapshot) throw new Error('Import and inspect a recovery snapshot first.');
      if (activeDataset && snapshot.datasetId !== activeDataset.datasetId) {
        throw new Error('The imported snapshot belongs to a different Team dataset.');
      }
      const requiredDatasetName = activeDataset?.displayName ?? snapshot.datasetName;
      if (state.restoreConfirmation !== requiredDatasetName) {
        throw new Error('Type the exact dataset name to authorize restore.');
      }
      const reason = state.restoreReason.trim();
      if (!reason) throw new Error('Enter an attributed restore reason.');
      if (state.emergencyRestoreRequired && !state.emergencyRestoreAcknowledged) {
        throw new Error('Acknowledge the Recovery agent safety-snapshot failure before retrying.');
      }
      const restoreResult = await recoveryPort.restoreSnapshot({
        datasetId: snapshot.datasetId,
        snapshot,
        typedDatasetName: requiredDatasetName,
        reason,
        emergencyOverrideAcknowledged:
          state.emergencyRestoreRequired && state.emergencyRestoreAcknowledged,
      });
      if (restoreResult.status === 'emergency-override-required') {
        setState(current => ({
          ...current,
          emergencyRestoreRequired: true,
          emergencyRestoreAcknowledged: false,
          emergencyRestoreFailureMessage: restoreResult.message,
        }));
        return 'Automatic pre-restore safety snapshot failed. Review the emergency retry warning.';
      }
      const restoredDatasetIsOwned = await onRestored(snapshot.datasetId);
      const snapshots = await recoveryPort.listSnapshots({ datasetId: snapshot.datasetId });
      setState(current => ({
        ...current,
        importedSnapshot: null,
        snapshots,
        restoreConfirmation: '',
        restoreReason: '',
        emergencyRestoreRequired: false,
        emergencyRestoreAcknowledged: false,
        emergencyRestoreFailureMessage: undefined,
      }));
      return state.emergencyRestoreRequired
        ? 'Recovery snapshot restored.'
        : restoredDatasetIsOwned
          ? 'Recovery snapshot restored and reopened.'
          : 'Recovery snapshot restored. Sign in as the configured target owner to reopen it.';
    });
  }, [activeDataset, onRestored, recoveryPort, runAction, state]);

  const actions = useMemo<RecoveryActions>(
    () => ({
      onRecoveryAgentEndpointChange: recoveryAgentEndpoint =>
        setState(current => ({ ...current, recoveryAgentEndpoint })),
      onRecoveryAgentTokenChange: recoveryAgentToken =>
        setState(current => ({ ...current, recoveryAgentToken })),
      onRecoveryAgentNonceChange: recoveryAgentNonce =>
        setState(current => ({ ...current, recoveryAgentNonce })),
      onConnectRecoveryAgent: () => void connectRecoveryAgent(),
      onRefreshRecoveryAgentStatus: () => void refreshRecoveryAgentStatus(),
      onRefreshSnapshots: () => void refreshSnapshots(),
      onSnapshotLabelChange: snapshotLabel => setState(current => ({ ...current, snapshotLabel })),
      onCreateSnapshot: () => void createSnapshot(),
      onDownloadSnapshot: snapshotId => void downloadSnapshot(snapshotId),
      onImportSnapshot: file => void importSnapshot(file),
      onRestoreConfirmationChange: restoreConfirmation =>
        setState(current => ({ ...current, restoreConfirmation })),
      onRestoreReasonChange: restoreReason => setState(current => ({ ...current, restoreReason })),
      onEmergencyRestoreAcknowledgedChange: emergencyRestoreAcknowledged =>
        setState(current => ({ ...current, emergencyRestoreAcknowledged })),
      onRestoreImportedSnapshot: () => void restoreImportedSnapshot(),
    }),
    [
      connectRecoveryAgent,
      refreshRecoveryAgentStatus,
      createSnapshot,
      refreshSnapshots,
      downloadSnapshot,
      importSnapshot,
      restoreImportedSnapshot,
    ]
  );
  const resetAccess = useCallback(
    async (dataset: ActiveTeamDatasetSummary, confirmation: string) => {
      requireConnectedRecoveryAgent(state);
      if (confirmation !== dataset.displayName) {
        throw new Error('Type the exact dataset name to authorize a global reset.');
      }
      return recoveryPort.globalResetAndRotate({
        datasetId: dataset.datasetId,
        datasetName: dataset.displayName,
      });
    },
    [recoveryPort, state]
  );
  return { state, actions, selectDataset, resetAccess };
}

function requireDataset(dataset: ActiveTeamDatasetSummary | null): ActiveTeamDatasetSummary {
  if (!dataset) throw new Error('Reopen an owned Team dataset first.');
  return dataset;
}
function requireConnectedRecoveryAgent(state: OperatorSnapshotRecoveryState): void {
  if (state.recoveryAgent.state !== 'connected')
    throw new Error('Connect the team-run local recovery agent first.');
}
function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}
function sanitizeRecoveryAgentStatus(
  status: OperatorSnapshotRecoveryState['recoveryAgent'],
  secrets: string[]
): OperatorSnapshotRecoveryState['recoveryAgent'] {
  return {
    ...status,
    ...(status.message ? { message: redactSecrets(status.message, secrets) } : {}),
  };
}

function redactSecrets(value: string, secrets: string[]): string {
  return secrets
    .filter(secret => secret.length > 0)
    .reduce((sanitized, secret) => sanitized.split(secret).join('[redacted]'), value);
}
