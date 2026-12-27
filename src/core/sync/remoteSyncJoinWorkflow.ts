import {
  createJoinDatasetInput,
  createRemoteSyncConnection,
  parseDatasetJoinArtifact,
  type RemoteSyncConnection,
  type RemoteSyncDeviceDefaults,
} from './remoteSyncConnection';
import {
  applyEventSyncScopeChangePlan,
  planEventSyncScopeChange,
  reviewScopeDiscard,
  type EventSyncScopeChangeResult,
} from './eventSyncScope';
import { createScoutRemoteSyncClientForConnection } from './remoteSyncClientFactory';
import type { DatasetJoinInvitation } from './supportedRemoteSyncBackend';
import type { DatasetAdmissionClient } from './types';
import { preservePostRejoinRecoveryData } from './rejoinRecoveryPreparation';
import { canonicalDocumentQueue } from './canonicalDocumentQueue';
import { collectLocalWorkForJoin } from './joinLocalWork';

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
  confirmation?: string;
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
  adapterOverride?: DatasetAdmissionClient
): Promise<JoinTeamDatasetResult> {
  const artifact = parseArtifactOrThrow(request.rawArtifact);
  const candidate = createRemoteSyncConnection(artifact, request.deviceDefaults);
  const eventKeys =
    candidate.eventSyncScope.mode === 'all' ? undefined : candidate.eventSyncScope.eventKeys;
  const plan = await planEventSyncScopeChange(eventKeys, candidate);

  const review = reviewScopeDiscard(plan, request.confirmation, 'joining');
  if (review) return { status: 'confirmation-required', scopeChange: review };

  const adapter = adapterOverride ?? createScoutRemoteSyncClientForConnection(candidate);
  const identity = await adapter.joinDataset(createJoinDatasetInput(artifact, candidate));
  const admittedConnection: RemoteSyncConnection = {
    ...candidate,
    deviceDisplayName: identity.displayName,
    joinedAt: identity.joinedAt,
  };
  await preservePostRejoinRecoveryData(admittedConnection);
  // Queue before saving the connection, so closing the app cannot separate the two.
  const localWork = await collectLocalWorkForJoin(admittedConnection);
  let scopeChange: EventSyncScopeChangeResult;
  try {
    await canonicalDocumentQueue.enqueueAll(localWork);
    scopeChange = await applyEventSyncScopeChangePlan(plan, admittedConnection);
  } catch (error) {
    await canonicalDocumentQueue.discardDevice(
      admittedConnection.datasetId,
      admittedConnection.deviceId
    );
    throw error;
  }

  return {
    status: 'joined',
    connection: admittedConnection,
    scopeChange,
  };
}

function parseArtifactOrThrow(rawArtifact: string): DatasetJoinInvitation {
  const parsed = parseDatasetJoinArtifact(rawArtifact);

  if (!parsed.ok) {
    throw new Error(toScoutFacingArtifactError(parsed.error));
  }

  return parsed.artifact;
}

function createJoinArtifactReview(artifact: DatasetJoinInvitation): JoinArtifactReview {
  return {
    datasetId: artifact.datasetId,
    datasetName: artifact.datasetName,
    recommendedEventKeys: artifact.recommendedEventKeys,
  };
}

function toScoutFacingArtifactError(error: string): string {
  return /backend|credential|connection/i.test(error)
    ? 'Join artifact is missing or contains unsupported connection information.'
    : error;
}
