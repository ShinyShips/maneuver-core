import {
  createInitialOperatorDatasetWorkspaceState,
  transitionOperatorDatasetWorkspace,
} from './operatorDatasetWorkspaceState';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  OperatorDatasetWorkspaceActions,
  OperatorDatasetWorkspaceState,
  OperatorJoinArtifact,
  OperatorRecoveryDecision,
} from './operatorWorkspaceTypes';
import type {
  CanonicalCleanupTarget,
  OperatorBrowserEffects,
  UtilitiesOperatorService,
  UtilitiesRecoveryAgentPort,
} from './utilitiesOperatorService';
import { useOperatorSnapshotRecoveryController } from './useOperatorSnapshotRecoveryController';
import { defaultOperatorBrowserEffects } from './operatorBrowserEffects';

export interface OperatorDatasetWorkspaceController {
  state: OperatorDatasetWorkspaceState;
  actions: OperatorDatasetWorkspaceActions;
}

export interface OperatorDatasetWorkspaceControllerOptions {
  onGlobalResetAcknowledged(input: { datasetId: string }): void;
  browserEffects?: OperatorBrowserEffects;
}

export function useOperatorDatasetWorkspaceController(
  service: UtilitiesOperatorService,
  recoveryPort: UtilitiesRecoveryAgentPort,
  {
    onGlobalResetAcknowledged,
    browserEffects = defaultOperatorBrowserEffects,
  }: OperatorDatasetWorkspaceControllerOptions
): OperatorDatasetWorkspaceController {
  const [workspace, setState] = useState(createInitialOperatorDatasetWorkspaceState);

  useEffect(() => {
    let active = true;
    setState(current => ({
      ...current,
      busyAction: 'list-owned-datasets',
      error: undefined,
    }));
    void service
      .listOwnedDatasets()
      .then(ownedDatasets => {
        if (!active) return;
        setState(current => ({
          ...current,
          ownedDatasets,
          selectedOwnedDatasetId:
            current.selectedOwnedDatasetId || ownedDatasets[0]?.datasetId || '',
          busyAction: undefined,
        }));
      })
      .catch(error => {
        if (!active) return;
        setState(current => ({
          ...current,
          busyAction: undefined,
          error: errorMessage(error, 'Owned Team datasets could not be loaded.'),
        }));
      });
    return () => {
      active = false;
    };
  }, [service]);

  const runAction = useCallback(
    async (busyAction: string, operation: () => Promise<string>): Promise<void> => {
      setState(current => ({
        ...current,
        busyAction,
        error: undefined,
        status: undefined,
      }));
      try {
        const status = await operation();
        setState(current => ({ ...current, busyAction: undefined, status }));
      } catch (error) {
        setState(current => ({
          ...current,
          busyAction: undefined,
          error: errorMessage(error, 'The operator action failed.'),
        }));
      }
    },
    []
  );

  const readDatasetProjection = useCallback(
    async (datasetId: string, preferredBatchId = '') => {
      const [opened, health] = await Promise.all([
        service.openDataset({ datasetId }),
        service.getDatasetHealth({ datasetId }),
      ]);
      const cleanupAuthority = service.getCleanupAuthorityState();
      const rejoinBatches =
        cleanupAuthority.state === 'ready' && cleanupAuthority.datasetId === datasetId
          ? await service.listRejoinBatches({ datasetId })
          : [];
      const selectedRejoinBatchId = rejoinBatches.some(batch => batch.batchId === preferredBatchId)
        ? preferredBatchId
        : (rejoinBatches[0]?.batchId ?? '');
      const rejoinPreview = selectedRejoinBatchId
        ? await service.previewRejoinBatch({ datasetId, batchId: selectedRejoinBatchId })
        : null;
      return {
        activeDataset: opened.dataset,
        joinedDevices: opened.joinedDevices,
        health,
        cleanupAuthority,
        rejoinBatches,
        selectedRejoinBatchId,
        rejoinPreview,
      };
    },
    [service]
  );

  const onRestored = useCallback(
    async (datasetId: string): Promise<boolean> => {
      const ownedDatasets = await service.listOwnedDatasets();
      const isOwned = ownedDatasets.some(dataset => dataset.datasetId === datasetId);
      const projection = isOwned
        ? await readDatasetProjection(datasetId, workspace.selectedRejoinBatchId)
        : null;
      setState(current => ({
        ...current,
        ...(projection ?? {}),
        ownedDatasets,
        selectedOwnedDatasetId: isOwned ? datasetId : current.selectedOwnedDatasetId,
      }));
      return isOwned;
    },
    [readDatasetProjection, service, workspace.selectedRejoinBatchId]
  );
  const recovery = useOperatorSnapshotRecoveryController({
    activeDataset: workspace.activeDataset,
    recoveryPort,
    browserEffects,
    runAction,
    onRestored,
  });
  const state = useMemo<OperatorDatasetWorkspaceState>(
    () => ({ ...workspace, ...recovery.state }),
    [workspace, recovery.state]
  );

  const reopenDataset = useCallback(async () => {
    await runAction('reopen-dataset', async () => {
      const datasetId = state.selectedOwnedDatasetId;
      if (!datasetId) throw new Error('Select an owned Team dataset before reopening it.');
      const [projection, currentJoinArtifact] = await Promise.all([
        readDatasetProjection(datasetId),
        service.serializeCurrentJoinArtifact({ datasetId }),
      ]);
      await recovery.selectDataset(datasetId);
      setState(current =>
        transitionOperatorDatasetWorkspace(current, {
          type: 'dataset-opened',
          projection,
          currentJoinArtifact,
        })
      );
      return `Reopened ${projection.activeDataset.displayName}.`;
    });
  }, [readDatasetProjection, recovery, runAction, service, state]);

  const refreshHealth = useCallback(async () => {
    await runAction('refresh-health', async () => {
      const dataset = requireActiveDataset(state);
      const health = await service.getDatasetHealth({ datasetId: dataset.datasetId });
      setState(current => ({ ...current, health }));
      return `Refreshed health for ${dataset.displayName}.`;
    });
  }, [runAction, service, state]);

  const copyArtifact = useCallback(
    async (kind: 'current' | 'replacement') => {
      await runAction(`copy-${kind}-artifact`, async () => {
        const artifact = requireArtifact(state, kind);
        await browserEffects.copyText(artifact.json);
        return `${capitalize(kind)} join artifact copied.`;
      });
    },
    [browserEffects, runAction, state]
  );

  const downloadArtifact = useCallback(
    async (kind: 'current' | 'replacement') => {
      await runAction(`download-${kind}-artifact`, async () => {
        const dataset = requireActiveDataset(state);
        const artifact = requireArtifact(state, kind);
        browserEffects.downloadText({
          fileName: `${toFileSlug(dataset.displayName)}-${kind}-join-artifact.json`,
          text: artifact.json,
          mediaType: 'application/json',
        });
        return `${capitalize(kind)} join artifact downloaded.`;
      });
    },
    [browserEffects, runAction, state]
  );

  const rotateJoinCredential = useCallback(async () => {
    await runAction('rotate-join-credential', async () => {
      const dataset = requireActiveDataset(state);
      if (!state.rotationAcknowledged) {
        throw new Error('Acknowledge that active join artifacts will be invalidated.');
      }
      const replacementJoinArtifact = await service.rotateJoinCredential({
        datasetId: dataset.datasetId,
      });
      const projection = await readDatasetProjection(
        dataset.datasetId,
        state.selectedRejoinBatchId
      );
      setState(current =>
        transitionOperatorDatasetWorkspace(current, {
          type: 'join-access-rotated',
          projection,
          replacementJoinArtifact,
        })
      );
      return 'Join access issued. If an active credential existed, it was rotated and invalidated.';
    });
  }, [readDatasetProjection, runAction, service, state]);

  const createCleanupProvisioningArtifact = useCallback(async () => {
    await runAction('create-cleanup-provisioning-artifact', async () => {
      const dataset = requireActiveDataset(state);
      const deviceId = state.cleanupProvisioningTargetDeviceId.trim();
      if (!deviceId)
        throw new Error('Select the joined device that will receive cleanup authority.');
      const cleanupProvisioningArtifact = await service.createCleanupProvisioningArtifact({
        datasetId: dataset.datasetId,
        deviceId,
      });
      setState(current => ({ ...current, cleanupProvisioningArtifact }));
      return 'Device-targeted cleanup provisioning artifact created. Transfer it securely.';
    });
  }, [runAction, service, state]);

  const copyCleanupProvisioningArtifact = useCallback(async () => {
    await runAction('copy-cleanup-provisioning-artifact', async () => {
      const artifact = requireCleanupProvisioningArtifact(state);
      await browserEffects.copyText(artifact.json);
      return 'Cleanup provisioning artifact copied.';
    });
  }, [browserEffects, runAction, state]);

  const downloadCleanupProvisioningArtifact = useCallback(async () => {
    await runAction('download-cleanup-provisioning-artifact', async () => {
      const dataset = requireActiveDataset(state);
      const artifact = requireCleanupProvisioningArtifact(state);
      browserEffects.downloadText({
        fileName: `${toFileSlug(dataset.displayName)}-${toFileSlug(
          artifact.provisionedDeviceId
        )}-cleanup-provisioning.json`,
        text: artifact.json,
        mediaType: 'application/json',
      });
      return 'Cleanup provisioning artifact downloaded.';
    });
  }, [browserEffects, runAction, state]);

  const provisionCleanupAuthority = useCallback(async () => {
    await runAction('provision-cleanup-authority', async () => {
      const dataset = requireActiveDataset(state);
      const artifactJson = state.cleanupProvisioningArtifactJson.trim();
      if (!artifactJson) throw new Error('Paste a device-targeted cleanup provisioning artifact.');
      let cleanupAuthority: OperatorDatasetWorkspaceState['cleanupAuthority'];
      try {
        cleanupAuthority = await service.provisionCleanupAuthority({ artifactJson });
      } catch (error) {
        setState(current => ({
          ...current,
          cleanupAuthority: service.getCleanupAuthorityState(),
        }));
        throw error;
      }
      if (cleanupAuthority.datasetId !== dataset.datasetId) {
        await service.disconnectCleanupAuthority();
        throw new Error('The cleanup provisioning artifact belongs to another Team dataset.');
      }
      const projection = await readDatasetProjection(dataset.datasetId);
      setState(current => ({
        ...current,
        ...projection,
        cleanupAuthority,
        cleanupProvisioningArtifactJson: '',
      }));
      return `Cleanup authority provisioned for ${cleanupAuthority.deviceDisplayName ?? cleanupAuthority.deviceId}.`;
    });
  }, [readDatasetProjection, runAction, service, state]);

  const disconnectCleanupAuthority = useCallback(async () => {
    await runAction('disconnect-cleanup-authority', async () => {
      try {
        await service.disconnectCleanupAuthority();
      } catch (error) {
        setState(current => ({
          ...current,
          cleanupAuthority: service.getCleanupAuthorityState(),
        }));
        throw error;
      }
      setState(current =>
        transitionOperatorDatasetWorkspace(current, { type: 'cleanup-disconnected' })
      );
      return 'Cleanup authority disconnected from this browser session.';
    });
  }, [runAction, service]);

  const cleanupCanonicalDocuments = useCallback(async () => {
    await runAction('cleanup-canonical-documents', async () => {
      const dataset = requireActiveDataset(state);
      requireCleanupAuthority(state, dataset.datasetId);
      const targets = parseCanonicalCleanupTargets(state.cleanupTargetsText);
      const reason = state.cleanupReason.trim();
      if (!reason) throw new Error('Enter an attributed cleanup reason.');
      if (!state.cleanupAcknowledged) {
        throw new Error('Acknowledge that cleanup is replicated to every joined device.');
      }
      await service.cleanupCanonicalDocuments({
        datasetId: dataset.datasetId,
        targets,
        reason,
      });
      const projection = await readDatasetProjection(
        dataset.datasetId,
        state.selectedRejoinBatchId
      );
      setState(current => ({
        ...current,
        ...projection,
        cleanupTargetsText: '',
        cleanupReason: '',
        cleanupAcknowledged: false,
      }));
      return `Removed ${targets.length} canonical document${targets.length === 1 ? '' : 's'}.`;
    });
  }, [readDatasetProjection, runAction, service, state]);

  const revokeDevice = useCallback(async () => {
    await runAction('revoke-device', async () => {
      const dataset = requireActiveDataset(state);
      requireCleanupAuthority(state, dataset.datasetId);
      if (!state.revocationTargetDeviceId) throw new Error('Select a joined device to revoke.');
      if (!state.revocationAcknowledged) {
        throw new Error('Acknowledge that the selected device will lose Remote sync access.');
      }
      const deviceId = state.revocationTargetDeviceId;
      await service.revokeJoinedDevice({ datasetId: dataset.datasetId, deviceId });
      const projection = await readDatasetProjection(
        dataset.datasetId,
        state.selectedRejoinBatchId
      );
      setState(current => ({
        ...current,
        ...projection,
        revocationTargetDeviceId: '',
        revocationAcknowledged: false,
      }));
      return `Revoked joined device ${deviceId}.`;
    });
  }, [readDatasetProjection, runAction, service, state]);

  const globalResetAndRotate = useCallback(async () => {
    await runAction('global-reset-and-rotate', async () => {
      const dataset = requireActiveDataset(state);
      const replacementJoinArtifact = await recovery.resetAccess(
        dataset,
        state.globalResetConfirmation
      );
      onGlobalResetAcknowledged({ datasetId: dataset.datasetId });
      const projection = await readDatasetProjection(dataset.datasetId);
      setState(current =>
        transitionOperatorDatasetWorkspace(current, {
          type: 'access-reset',
          projection,
          replacementJoinArtifact,
        })
      );
      return 'Global reset completed. Every scout must use the replacement join artifact.';
    });
  }, [onGlobalResetAcknowledged, readDatasetProjection, recovery, runAction, state]);

  const selectRejoinBatch = useCallback(
    async (batchId: string) => {
      setState(current => ({ ...current, selectedRejoinBatchId: batchId }));
      await runAction('preview-rejoin-batch', async () => {
        const dataset = requireActiveDataset(state);
        requireCleanupAuthority(state, dataset.datasetId);
        const rejoinPreview = batchId
          ? await service.previewRejoinBatch({ datasetId: dataset.datasetId, batchId })
          : null;
        setState(current => ({ ...current, selectedRejoinBatchId: batchId, rejoinPreview }));
        return batchId ? 'Rejoin recovery preview loaded.' : 'No recovery batch selected.';
      });
    },
    [runAction, service, state]
  );

  const reviewRejoinEntries = useCallback(
    async (decisions: OperatorRecoveryDecision[]) => {
      await runAction('review-rejoin-entry', async () => {
        const dataset = requireActiveDataset(state);
        requireCleanupAuthority(state, dataset.datasetId);
        const batchId = requireSelectedRejoinBatch(state);
        await service.reviewRejoinEntries({ datasetId: dataset.datasetId, batchId, decisions });
        const projection = await readDatasetProjection(dataset.datasetId, batchId);
        setState(current => ({ ...current, ...projection }));
        return 'Recovery decisions saved and dataset projections refreshed.';
      });
    },
    [readDatasetProjection, runAction, service, state]
  );

  const reconsiderHeldRejoinEntry = useCallback(
    async (entryId: string) => {
      await runAction('reconsider-rejoin-entry', async () => {
        const dataset = requireActiveDataset(state);
        requireCleanupAuthority(state, dataset.datasetId);
        const batchId = requireSelectedRejoinBatch(state);
        await service.reconsiderHeldRejoinEntry({
          datasetId: dataset.datasetId,
          batchId,
          entryId,
        });
        const projection = await readDatasetProjection(dataset.datasetId, batchId);
        setState(current => ({ ...current, ...projection }));
        return 'Held recovery entry returned to pending operator review.';
      });
    },
    [readDatasetProjection, runAction, service, state]
  );

  const actions = useMemo<OperatorDatasetWorkspaceActions>(
    () => ({
      onSelectedOwnedDatasetIdChange: selectedOwnedDatasetId =>
        setState(current => ({ ...current, selectedOwnedDatasetId })),
      onReopenDataset: () => void reopenDataset(),
      onRefreshHealth: () => void refreshHealth(),
      onCopyJoinArtifact: kind => void copyArtifact(kind),
      onDownloadJoinArtifact: kind => void downloadArtifact(kind),
      onCleanupProvisioningTargetDeviceIdChange: cleanupProvisioningTargetDeviceId =>
        setState(current => ({ ...current, cleanupProvisioningTargetDeviceId })),
      onCreateCleanupProvisioningArtifact: () => void createCleanupProvisioningArtifact(),
      onCopyCleanupProvisioningArtifact: () => void copyCleanupProvisioningArtifact(),
      onDownloadCleanupProvisioningArtifact: () => void downloadCleanupProvisioningArtifact(),
      onCleanupProvisioningArtifactJsonChange: cleanupProvisioningArtifactJson =>
        setState(current => ({ ...current, cleanupProvisioningArtifactJson })),
      onProvisionCleanupAuthority: () => void provisionCleanupAuthority(),
      onDisconnectCleanupAuthority: () => void disconnectCleanupAuthority(),
      onRotationAcknowledgedChange: rotationAcknowledged =>
        setState(current => ({ ...current, rotationAcknowledged })),
      onRotateJoinCredential: () => void rotateJoinCredential(),
      onCleanupTargetsTextChange: cleanupTargetsText =>
        setState(current => ({ ...current, cleanupTargetsText })),
      onCleanupReasonChange: cleanupReason => setState(current => ({ ...current, cleanupReason })),
      onCleanupAcknowledgedChange: cleanupAcknowledged =>
        setState(current => ({ ...current, cleanupAcknowledged })),
      onCleanupCanonicalDocuments: () => void cleanupCanonicalDocuments(),
      onRevocationTargetDeviceIdChange: revocationTargetDeviceId =>
        setState(current => ({ ...current, revocationTargetDeviceId })),
      onRevocationAcknowledgedChange: revocationAcknowledged =>
        setState(current => ({ ...current, revocationAcknowledged })),
      onRevokeDevice: () => void revokeDevice(),
      onGlobalResetConfirmationChange: globalResetConfirmation =>
        setState(current => ({ ...current, globalResetConfirmation })),
      onGlobalResetAndRotate: () => void globalResetAndRotate(),
      onSelectedRejoinBatchIdChange: batchId => void selectRejoinBatch(batchId),
      onReviewRejoinEntries: decisions => void reviewRejoinEntries(decisions),
      onReconsiderHeldRejoinEntry: entryId => void reconsiderHeldRejoinEntry(entryId),
      ...recovery.actions,
    }),
    [
      cleanupCanonicalDocuments,
      recovery.actions,
      copyArtifact,
      copyCleanupProvisioningArtifact,
      createCleanupProvisioningArtifact,
      disconnectCleanupAuthority,
      downloadArtifact,
      downloadCleanupProvisioningArtifact,
      globalResetAndRotate,
      reconsiderHeldRejoinEntry,
      refreshHealth,
      reopenDataset,
      provisionCleanupAuthority,
      reviewRejoinEntries,
      revokeDevice,
      rotateJoinCredential,
      selectRejoinBatch,
    ]
  );

  return { state, actions };
}

function requireActiveDataset(state: OperatorDatasetWorkspaceState) {
  if (!state.activeDataset) throw new Error('Reopen an owned Team dataset first.');
  return state.activeDataset;
}

function requireArtifact(
  state: OperatorDatasetWorkspaceState,
  kind: 'current' | 'replacement'
): OperatorJoinArtifact {
  const artifact = kind === 'current' ? state.currentJoinArtifact : state.replacementJoinArtifact;
  if (!artifact) throw new Error(`No ${kind} join artifact is available.`);
  return artifact;
}

function requireCleanupProvisioningArtifact(
  state: OperatorDatasetWorkspaceState
): NonNullable<OperatorDatasetWorkspaceState['cleanupProvisioningArtifact']> {
  if (!state.cleanupProvisioningArtifact) {
    throw new Error('No cleanup provisioning artifact is available.');
  }
  return state.cleanupProvisioningArtifact;
}

function requireCleanupAuthority(state: OperatorDatasetWorkspaceState, datasetId: string): void {
  if (state.cleanupAuthority.state !== 'ready' || state.cleanupAuthority.datasetId !== datasetId) {
    throw new Error(
      'Provision this same-origin joined device with a device-targeted Cleanup artifact first.'
    );
  }
}

function requireSelectedRejoinBatch(state: OperatorDatasetWorkspaceState): string {
  if (!state.selectedRejoinBatchId) throw new Error('Select a rejoin recovery batch first.');
  return state.selectedRejoinBatchId;
}

export function parseCanonicalCleanupTargets(value: string): CanonicalCleanupTarget[] {
  const targets = value
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const separator = line.indexOf('|');
      const documentType = line.slice(0, separator).trim();
      const documentId = line.slice(separator + 1).trim();
      if (separator <= 0 || !isCanonicalDocumentType(documentType) || !documentId) {
        throw new Error(
          `Invalid canonical cleanup target "${line}". Use match-scouting-entry, pit-scouting-entry, or scout-profile followed by |document-id.`
        );
      }
      return { documentType, documentId };
    });
  if (targets.length === 0) throw new Error('Enter at least one canonical document target.');
  if (targets.length > 5) {
    throw new Error(
      'A Cleanup-capable device can remove at most 5 canonical documents per action.'
    );
  }
  return targets;
}

function isCanonicalDocumentType(value: string): value is CanonicalCleanupTarget['documentType'] {
  return (
    value === 'match-scouting-entry' || value === 'pit-scouting-entry' || value === 'scout-profile'
  );
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function toFileSlug(value: string): string {
  return value.replace(/\W+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'team-dataset';
}

function capitalize(value: string): string {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}
