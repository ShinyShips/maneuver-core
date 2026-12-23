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
  OperatorBrowserEffects,
  UtilitiesOperatorService,
  UtilitiesRecoveryAgentPort,
} from './utilitiesOperatorService';
import {
  deleteInBatches,
  parseCanonicalCleanupTargets,
} from '@/core/sync/parseCanonicalCleanupTargets';
export { parseCanonicalCleanupTargets } from '@/core/sync/parseCanonicalCleanupTargets';
import { useOperatorSnapshotRecoveryController } from './useOperatorSnapshotRecoveryController';
import { defaultOperatorBrowserEffects } from './operatorBrowserEffects';

export interface OperatorDatasetWorkspaceController {
  state: OperatorDatasetWorkspaceState;
  actions: OperatorDatasetWorkspaceActions;
}

export interface OperatorDatasetWorkspaceControllerOptions {
  onGlobalResetAcknowledged: UtilitiesOperatorService['acknowledgeGlobalReset'];
  onInviteReplaced?(datasetId: string): void;
  browserEffects?: OperatorBrowserEffects;
}

export function useOperatorDatasetWorkspaceController(
  service: UtilitiesOperatorService,
  recoveryPort: UtilitiesRecoveryAgentPort,
  {
    onGlobalResetAcknowledged,
    onInviteReplaced,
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
          error: errorMessage(error, 'Your team spaces could not be loaded.'),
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
          error: errorMessage(error, 'Something went wrong. Try again.'),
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
          ? await service.listRejoinBatches({ datasetId }).catch(error => {
              if (service.setDeviceAccess && error?.code === 'permission-denied') {
                cleanupAuthority.state = 'unprovisioned';
                return [];
              }
              throw error;
            })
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
      if (!datasetId) throw new Error('Choose a team space first.');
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
      const { datasetId } = dataset;
      const [health, opened] = await Promise.all([
        service.getDatasetHealth({ datasetId }),
        service.openDataset({ datasetId }),
      ]);
      setState(current => ({ ...current, health, joinedDevices: opened.joinedDevices }));
      return `Updated the status for ${dataset.displayName}.`;
    });
  }, [runAction, service, state]);

  const copyArtifact = useCallback(
    async (kind: 'current' | 'replacement') => {
      await runAction(`copy-${kind}-artifact`, async () => {
        const artifact = requireArtifact(state, kind);
        await browserEffects.copyText(artifact.json);
        return `${capitalize(kind)} invite copied.`;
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
        return `${capitalize(kind)} invite downloaded.`;
      });
    },
    [browserEffects, runAction, state]
  );

  const rotateJoinCredential = useCallback(async () => {
    await runAction('rotate-join-credential', async () => {
      const dataset = requireActiveDataset(state);
      if (!state.rotationAcknowledged) {
        throw new Error('Confirm that old invites will stop working.');
      }
      const replacementJoinArtifact = await service.rotateJoinCredential({
        datasetId: dataset.datasetId,
      });
      onInviteReplaced?.(dataset.datasetId);
      setState(current => ({
        ...current,
        currentJoinArtifact: null,
        replacementJoinArtifact,
        rotationAcknowledged: false,
      }));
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
      return 'New invite ready. Any old invite has stopped working.';
    });
  }, [onInviteReplaced, readDatasetProjection, runAction, service, state]);

  const createCleanupProvisioningArtifact = useCallback(async () => {
    await runAction('create-cleanup-provisioning-artifact', async () => {
      const dataset = requireActiveDataset(state);
      const deviceId = state.cleanupProvisioningTargetDeviceId.trim();
      if (!deviceId) throw new Error('Choose a device to give permission to.');
      const cleanupProvisioningArtifact = await service.createCleanupProvisioningArtifact({
        datasetId: dataset.datasetId,
        deviceId,
      });
      setState(current => ({ ...current, cleanupProvisioningArtifact }));
      return 'Permission code ready. Only share it with the device you chose.';
    });
  }, [runAction, service, state]);

  const copyCleanupProvisioningArtifact = useCallback(async () => {
    await runAction('copy-cleanup-provisioning-artifact', async () => {
      const artifact = requireCleanupProvisioningArtifact(state);
      await browserEffects.copyText(artifact.json);
      return 'Permission code copied.';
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
      return 'Permission code downloaded.';
    });
  }, [browserEffects, runAction, state]);

  const provisionCleanupAuthority = useCallback(async () => {
    await runAction('provision-cleanup-authority', async () => {
      const dataset = requireActiveDataset(state);
      const artifactJson = state.cleanupProvisioningArtifactJson.trim();
      if (!artifactJson) throw new Error('Paste the permission code for this device.');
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
        throw new Error('This permission code is for a different team space.');
      }
      const projection = await readDatasetProjection(dataset.datasetId);
      setState(current => ({
        ...current,
        ...projection,
        cleanupAuthority,
        cleanupProvisioningArtifactJson: '',
      }));
      return `Permission granted to ${cleanupAuthority.deviceDisplayName ?? cleanupAuthority.deviceId}.`;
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
      return 'This browser can no longer manage team data.';
    });
  }, [runAction, service]);

  const cleanupCanonicalDocuments = useCallback(async () => {
    await runAction('cleanup-canonical-documents', async () => {
      const dataset = requireActiveDataset(state);
      requireCleanupAuthority(state, dataset.datasetId);
      const targets = parseCanonicalCleanupTargets(state.cleanupTargetsText);
      const reason = state.cleanupReason.trim();
      if (!reason) throw new Error('Explain why you’re deleting these records.');
      if (!state.cleanupAcknowledged) {
        throw new Error('Confirm that the records will be deleted for everyone.');
      }
      const datasetId = dataset.datasetId;
      try {
        await deleteInBatches(
          targets,
          batch => service.cleanupCanonicalDocuments({ datasetId, targets: batch, reason }),
          (cleanupProgress, cleanupTargetsText) =>
            setState(current => ({
              ...current,
              cleanupProgress,
              cleanupTargetsText,
              cleanupAcknowledged: false,
            }))
        );
      } finally {
        setState(current => ({ ...current, cleanupProgress: undefined }));
      }
      setState(current => ({ ...current, cleanupReason: '' }));
      try {
        const projection = await readDatasetProjection(datasetId, state.selectedRejoinBatchId);
        setState(current => ({ ...current, ...projection }));
      } catch {
        return 'Deleted all selected records. Refresh status to see the latest team data.';
      }
      return `Removed ${targets.length} shared record${targets.length === 1 ? '' : 's'}.`;
    });
  }, [readDatasetProjection, runAction, service, state]);

  const setDeviceAccess = useCallback(
    (deviceId: string, enabled: boolean, hours?: number) => {
      void runAction('set-device-access', async () => {
        const { datasetId } = requireActiveDataset(state);
        if (!service.setDeviceAccess) throw new Error('Device permissions unavailable.');
        await service.setDeviceAccess({
          datasetId,
          deviceId,
          enabled,
          expiresAt: hours ? Date.now() + hours * 3600000 : undefined,
        });
        const projection = await readDatasetProjection(datasetId, state.selectedRejoinBatchId);
        setState(current => ({ ...current, ...projection }));
        return enabled
          ? 'Permission granted. Tap Sync now on that device to show the controls.'
          : 'Permission removed. The device can still sync.';
      });
    },
    [runAction, service, state, readDatasetProjection]
  );

  const revokeDevice = useCallback(async () => {
    await runAction('revoke-device', async () => {
      const dataset = requireActiveDataset(state);
      requireCleanupAuthority(state, dataset.datasetId);
      if (!state.revocationTargetDeviceId) throw new Error('Choose a device to disconnect.');
      if (!state.revocationAcknowledged) {
        throw new Error('Confirm that this device will stop syncing.');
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
      return `Disconnected device ${deviceId}.`;
    });
  }, [readDatasetProjection, runAction, service, state]);

  const globalResetAndRotate = useCallback(async () => {
    await runAction('global-reset-and-rotate', async () => {
      const dataset = requireActiveDataset(state);
      if (service.disconnectEveryone && state.globalResetConfirmation !== dataset.displayName)
        throw new Error('Enter the exact team space name to disconnect everyone.');
      const replacementJoinArtifact = service.disconnectEveryone
        ? await service.disconnectEveryone({
            datasetId: dataset.datasetId,
            confirmation: state.globalResetConfirmation,
          })
        : await recovery.resetAccess(dataset, state.globalResetConfirmation);
      onGlobalResetAcknowledged({ datasetId: dataset.datasetId });
      // The reset is committed even if refreshing the device list fails.
      setState(current => ({
        ...current,
        currentJoinArtifact: null,
        replacementJoinArtifact,
        joinedDevices: [],
        globalResetConfirmation: '',
        cleanupProvisioningArtifact: null,
        cleanupProvisioningArtifactJson: '',
        cleanupProvisioningTargetDeviceId: '',
      }));
      const projection = await readDatasetProjection(dataset.datasetId);
      setState(current =>
        transitionOperatorDatasetWorkspace(current, {
          type: 'access-reset',
          projection,
          replacementJoinArtifact,
        })
      );
      return 'Everyone is disconnected. Share the new invite so scouts can join again.';
    });
  }, [onGlobalResetAcknowledged, readDatasetProjection, recovery, runAction, service, state]);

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
        return batchId ? 'Entries are ready to review.' : 'Choose work to review.';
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
        return 'Your decisions are saved.';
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
        return 'This entry is ready to review again.';
      });
    },
    [readDatasetProjection, runAction, service, state]
  );

  const { selectDataset, actions: recoveryActions } = recovery;
  const actions = useMemo<OperatorDatasetWorkspaceActions>(
    () => ({
      onSelectedOwnedDatasetIdChange: selectedOwnedDatasetId => {
        // Close the previous space before another selection can be acted on.
        void selectDataset(null);
        setState(current => ({
          ...createInitialOperatorDatasetWorkspaceState(),
          ownedDatasets: current.ownedDatasets,
          selectedOwnedDatasetId,
        }));
      },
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
      listCleanupRecords: service.listCleanupRecords,
      onCleanupTargetsTextChange: cleanupTargetsText =>
        setState(current => ({ ...current, cleanupTargetsText, cleanupAcknowledged: false })),
      onCleanupReasonChange: cleanupReason => setState(current => ({ ...current, cleanupReason })),
      onCleanupAcknowledgedChange: cleanupAcknowledged =>
        setState(current => ({ ...current, cleanupAcknowledged })),
      onCleanupCanonicalDocuments: () => void cleanupCanonicalDocuments(),
      onRevocationTargetDeviceIdChange: revocationTargetDeviceId =>
        setState(current => ({
          ...current,
          revocationTargetDeviceId,
          revocationAcknowledged: false,
        })),
      onRevocationAcknowledgedChange: revocationAcknowledged =>
        setState(current => ({ ...current, revocationAcknowledged })),
      onSetDeviceAccess: service.setDeviceAccess ? setDeviceAccess : undefined,
      onRevokeDevice: () => void revokeDevice(),
      onGlobalResetConfirmationChange: globalResetConfirmation =>
        setState(current => ({ ...current, globalResetConfirmation })),
      onGlobalResetAndRotate: () => void globalResetAndRotate(),
      onSelectedRejoinBatchIdChange: batchId => void selectRejoinBatch(batchId),
      onReviewRejoinEntries: decisions => void reviewRejoinEntries(decisions),
      onReconsiderHeldRejoinEntry: entryId => void reconsiderHeldRejoinEntry(entryId),
      ...recoveryActions,
    }),
    [
      cleanupCanonicalDocuments,
      recoveryActions,
      selectDataset,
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
      service,
      setDeviceAccess,
      revokeDevice,
      rotateJoinCredential,
      selectRejoinBatch,
    ]
  );

  return { state, actions };
}

function requireActiveDataset(state: OperatorDatasetWorkspaceState) {
  if (!state.activeDataset) throw new Error('Open a team space first.');
  return state.activeDataset;
}

function requireArtifact(
  state: OperatorDatasetWorkspaceState,
  kind: 'current' | 'replacement'
): OperatorJoinArtifact {
  const artifact = kind === 'current' ? state.currentJoinArtifact : state.replacementJoinArtifact;
  if (!artifact) throw new Error(`No ${kind} invite is available.`);
  return artifact;
}

function requireCleanupProvisioningArtifact(
  state: OperatorDatasetWorkspaceState
): NonNullable<OperatorDatasetWorkspaceState['cleanupProvisioningArtifact']> {
  if (!state.cleanupProvisioningArtifact) {
    throw new Error('Make a permission code first.');
  }
  return state.cleanupProvisioningArtifact;
}

function requireCleanupAuthority(state: OperatorDatasetWorkspaceState, datasetId: string): void {
  if (state.cleanupAuthority.state !== 'ready' || state.cleanupAuthority.datasetId !== datasetId) {
    throw new Error(
      'Join in the scouting app using this browser, then enter the permission code for this device.'
    );
  }
}

function requireSelectedRejoinBatch(state: OperatorDatasetWorkspaceState): string {
  if (!state.selectedRejoinBatchId) throw new Error('Choose work to review first.');
  return state.selectedRejoinBatchId;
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
