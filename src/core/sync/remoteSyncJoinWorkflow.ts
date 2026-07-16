import {
  createJoinDatasetInputFromConnection,
  createRemoteSyncConnection,
  parseDatasetJoinArtifact,
  type RemoteSyncConnection,
  type RemoteSyncDeviceDefaults,
} from './remoteSyncConnection';
import {
  applyEventSyncScopeChangePlan,
  planEventSyncScopeChange,
  type EventSyncScopeChangeResult,
} from './eventSyncScope';
import { createRemoteSyncAdapterForConnection } from './remoteSyncAdapterFactory';
import type { DatasetJoinArtifact, RemoteSyncClientAdapter } from './types';

export interface JoinArtifactReview {
  datasetId: string;
  datasetName: string;
  recommendedEventKeys?: string[];
}

export type InspectJoinArtifactResult =
  | { ok: true; review: JoinArtifactReview }
  | { ok: false; error: string };

export interface ReviewedJoinArtifact {
  rawArtifact: string;
  review: JoinArtifactReview;
}

export interface JoinArtifactIntakeState {
  draftArtifact: string;
  reviewedArtifact: ReviewedJoinArtifact | null;
  error: string | null;
}

export type JoinArtifactIntakeAction =
  | { type: 'edit-draft'; rawArtifact: string }
  | { type: 'review-artifact'; rawArtifact: string };

export interface JoinTeamDatasetRequest {
  rawArtifact: string;
  deviceDefaults: RemoteSyncDeviceDefaults;
  confirmScopeDiscard?: boolean;
}

export type JoinTeamDatasetResult =
  | {
      status: 'confirmation-required';
      scopeChange: EventSyncScopeChangeResult;
    }
  | {
      status: 'joined';
      connection: RemoteSyncConnection;
      scopeChange: EventSyncScopeChangeResult;
    };

type AdmissionAdapter = Pick<RemoteSyncClientAdapter, 'joinDataset'>;

export function createJoinArtifactIntakeState(): JoinArtifactIntakeState {
  return {
    draftArtifact: '',
    reviewedArtifact: null,
    error: null,
  };
}

export function reduceJoinArtifactIntake(
  _state: JoinArtifactIntakeState,
  action: JoinArtifactIntakeAction
): JoinArtifactIntakeState {
  if (action.type === 'edit-draft') {
    return {
      draftArtifact: action.rawArtifact,
      reviewedArtifact: null,
      error: null,
    };
  }

  const inspected = inspectJoinArtifact(action.rawArtifact);
  if (!inspected.ok) {
    return {
      draftArtifact: action.rawArtifact,
      reviewedArtifact: null,
      error: inspected.error,
    };
  }

  return {
    draftArtifact: action.rawArtifact,
    reviewedArtifact: {
      rawArtifact: action.rawArtifact,
      review: inspected.review,
    },
    error: null,
  };
}

export function inspectJoinArtifact(rawArtifact: string): InspectJoinArtifactResult {
  const parsed = parseDatasetJoinArtifact(rawArtifact);

  if (!parsed.ok) {
    return { ok: false, error: toScoutFacingArtifactError(parsed.error) };
  }

  return {
    ok: true,
    review: createJoinArtifactReview(parsed.artifact),
  };
}

export async function joinTeamDataset(
  request: JoinTeamDatasetRequest,
  adapterOverride?: AdmissionAdapter
): Promise<JoinTeamDatasetResult> {
  const artifact = parseArtifactOrThrow(request.rawArtifact);
  const candidate = createRemoteSyncConnection(artifact, request.deviceDefaults);
  const eventKeys =
    candidate.eventSyncScope.mode === 'all' ? undefined : candidate.eventSyncScope.eventKeys;
  const plan = await planEventSyncScopeChange(eventKeys, candidate);

  if (plan.unsyncedWriteCount > 0 && !request.confirmScopeDiscard) {
    return {
      status: 'confirmation-required',
      scopeChange: {
        status: 'confirmation-required',
        previousScope: plan.previousScope,
        nextScope: plan.nextScope,
        prunableRecordCount: plan.prunableEntries.length,
        unsyncedWriteCount: plan.unsyncedWriteCount,
        prunedRecordCount: 0,
        discardedQueueCount: 0,
      },
    };
  }

  const adapter = adapterOverride ?? createRemoteSyncAdapterForConnection(candidate);
  const identity = await adapter.joinDataset(createJoinDatasetInputFromConnection(candidate));
  const admittedConnection: RemoteSyncConnection = {
    ...candidate,
    deviceDisplayName: identity.displayName,
    joinedAt: identity.joinedAt,
  };
  const scopeChange = await applyEventSyncScopeChangePlan(plan, admittedConnection);

  return {
    status: 'joined',
    connection: admittedConnection,
    scopeChange,
  };
}

function parseArtifactOrThrow(rawArtifact: string): DatasetJoinArtifact {
  const parsed = parseDatasetJoinArtifact(rawArtifact);

  if (!parsed.ok) {
    throw new Error(toScoutFacingArtifactError(parsed.error));
  }

  return parsed.artifact;
}

function createJoinArtifactReview(artifact: DatasetJoinArtifact): JoinArtifactReview {
  const recommendedScope = artifact.recommendedDefaults?.scopeKey?.trim();

  return {
    datasetId: artifact.datasetId,
    datasetName: artifact.datasetName,
    recommendedEventKeys: recommendedScope ? [recommendedScope] : undefined,
  };
}

function toScoutFacingArtifactError(error: string): string {
  return /firebase|backend|credential|project/i.test(error)
    ? 'Join artifact is missing or contains unsupported connection information.'
    : error;
}
