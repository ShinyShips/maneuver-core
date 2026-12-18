import type {
  CanonicalSyncChange,
  CleanupDatasetEventRecord,
  DeviceRevocationDatasetEventRecord,
  JoinedDatasetOverview,
  JoinedDeviceIdentity,
  JoinedDeviceSummary,
  RestoreDatasetEventRecord,
  SharedRestoreEvent,
  TeamDataset,
} from './types';

export interface CleanupCapabilityProjection {
  deviceId: string;
  expiresAt?: number;
  revokedAt?: number;
}

export interface JoinedDatasetOverviewProjectionInput {
  dataset: TeamDataset;
  documentCount: number;
  currentCursor: number;
  devices: JoinedDeviceIdentity[];
  cleanupCapabilities: CleanupCapabilityProjection[];
  changes: CanonicalSyncChange[];
  sharedCleanupEvents: CleanupDatasetEventRecord[];
  sharedDeviceRevocationEvents: DeviceRevocationDatasetEventRecord[];
  sharedRestoreEvents: SharedRestoreEvent[];
  checkedAt: number;
}

const RECENT_AUDIT_EVENT_LIMIT = 10;

export function projectJoinedDatasetOverview(
  input: JoinedDatasetOverviewProjectionInput
): JoinedDatasetOverview {
  const activeDevices = input.devices
    .filter(
      identity => identity.datasetId === input.dataset.datasetId && identity.revokedAt === undefined
    )
    .map(identity => ({
      deviceId: identity.deviceId,
      displayName: identity.displayName,
    }))
    .sort(compareDeviceSummaries);
  const provisionedDeviceIds = new Set(
    input.cleanupCapabilities
      .filter(
        capability =>
          capability.revokedAt === undefined &&
          (capability.expiresAt === undefined || capability.expiresAt > input.checkedAt)
      )
      .map(capability => capability.deviceId)
  );
  const latestChange = input.changes
    .slice()
    .sort((left, right) => right.cursor - left.cursor || right.changedAt - left.changedAt)[0];
  const recentCleanupEvents = input.sharedCleanupEvents
    .filter(event => event.datasetId === input.dataset.datasetId)
    .slice()
    .sort(compareRecentEvents)
    .slice(0, RECENT_AUDIT_EVENT_LIMIT)
    .map(event => structuredClone(event));
  const recentDeviceRevocationEvents = input.sharedDeviceRevocationEvents
    .filter(event => event.datasetId === input.dataset.datasetId)
    .slice()
    .sort(compareRecentEvents)
    .slice(0, RECENT_AUDIT_EVENT_LIMIT)
    .map(event => structuredClone(event));
  const recentRestoreEvents = input.sharedRestoreEvents
    .slice()
    .sort(compareRecentEvents)
    .slice(0, RECENT_AUDIT_EVENT_LIMIT)
    .map(event => structuredClone(event));

  return {
    datasetId: input.dataset.datasetId,
    summary: {
      documentCount: input.documentCount,
      joinedDeviceCount: activeDevices.length,
      currentCursor: input.currentCursor,
      createdAt: input.dataset.createdAt,
      lastChangedAt: latestChange?.changedAt,
    },
    joinedDevices: activeDevices,
    cleanupCapableDevices: activeDevices.filter(device =>
      provisionedDeviceIds.has(device.deviceId)
    ),
    recentCleanupEvents,
    recentDeviceRevocationEvents,
    recentRestoreEvents,
    checkedAt: input.checkedAt,
  };
}

function compareDeviceSummaries(left: JoinedDeviceSummary, right: JoinedDeviceSummary): number {
  return (
    left.displayName.localeCompare(right.displayName) || left.deviceId.localeCompare(right.deviceId)
  );
}

function compareRecentEvents(
  left: { eventId: string; occurredAt: number },
  right: { eventId: string; occurredAt: number }
): number {
  return right.occurredAt - left.occurredAt || left.eventId.localeCompare(right.eventId);
}

export function createSharedRestoreEvent(event: RestoreDatasetEventRecord): SharedRestoreEvent {
  return {
    eventId: event.eventId,
    actorDeviceId: event.actorDeviceId,
    actorDisplayName: event.actorDisplayName,
    occurredAt: event.occurredAt,
    snapshotId: event.snapshotId,
    snapshotLabel: event.snapshotLabel,
    ...(event.reason === undefined ? {} : { reason: event.reason }),
  };
}
