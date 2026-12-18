import type { OperatorDatasetState, OperatorJoinArtifact } from './operatorWorkspaceTypes';

export type OperatorDatasetProjection = Pick<
  OperatorDatasetState,
  | 'activeDataset'
  | 'joinedDevices'
  | 'health'
  | 'cleanupAuthority'
  | 'rejoinBatches'
  | 'selectedRejoinBatchId'
  | 'rejoinPreview'
>;

type OperatorDatasetTransition =
  | {
      type: 'dataset-opened';
      projection: OperatorDatasetProjection;
      currentJoinArtifact: OperatorJoinArtifact | null;
    }
  | {
      type: 'join-access-rotated';
      projection: OperatorDatasetProjection;
      replacementJoinArtifact: OperatorJoinArtifact;
    }
  | { type: 'cleanup-disconnected' }
  | {
      type: 'access-reset';
      projection: OperatorDatasetProjection;
      replacementJoinArtifact: OperatorJoinArtifact;
    };

export function createInitialOperatorDatasetWorkspaceState(): OperatorDatasetState {
  return {
    ownedDatasets: [],
    selectedOwnedDatasetId: '',
    activeDataset: null,
    health: { state: 'idle' },
    currentJoinArtifact: null,
    replacementJoinArtifact: null,
    ...clearedCleanupProvisioning(),
    cleanupAuthority: { state: 'unprovisioned' },
    rotationAcknowledged: false,
    cleanupTargetsText: '',
    cleanupReason: '',
    cleanupAcknowledged: false,
    joinedDevices: [],
    revocationTargetDeviceId: '',
    revocationAcknowledged: false,
    globalResetConfirmation: '',
    rejoinBatches: [],
    selectedRejoinBatchId: '',
    rejoinPreview: null,
  };
}

/** Apply successful lifecycle changes together with the drafts and authority they invalidate. */
export function transitionOperatorDatasetWorkspace(
  current: OperatorDatasetState,
  transition: OperatorDatasetTransition
): OperatorDatasetState {
  switch (transition.type) {
    case 'dataset-opened':
      return {
        ...current,
        ...transition.projection,
        currentJoinArtifact: transition.currentJoinArtifact,
        replacementJoinArtifact: null,
        ...clearedCleanupProvisioning(),
        rotationAcknowledged: false,
        cleanupTargetsText: '',
        cleanupReason: '',
        cleanupAcknowledged: false,
        revocationTargetDeviceId: '',
        revocationAcknowledged: false,
        globalResetConfirmation: '',
      };
    case 'join-access-rotated':
      return {
        ...current,
        ...transition.projection,
        currentJoinArtifact: null,
        replacementJoinArtifact: transition.replacementJoinArtifact,
        rotationAcknowledged: false,
      };
    case 'cleanup-disconnected':
      return {
        ...current,
        cleanupAuthority: { state: 'unprovisioned' },
        rejoinBatches: [],
        selectedRejoinBatchId: '',
        rejoinPreview: null,
      };
    case 'access-reset':
      return {
        ...current,
        ...transition.projection,
        currentJoinArtifact: null,
        replacementJoinArtifact: transition.replacementJoinArtifact,
        ...clearedCleanupProvisioning(),
        cleanupAuthority: { state: 'unprovisioned' },
        globalResetConfirmation: '',
      };
  }
}

function clearedCleanupProvisioning() {
  return {
    cleanupProvisioningArtifact: null,
    cleanupProvisioningTargetDeviceId: '',
    cleanupProvisioningArtifactJson: '',
  };
}
