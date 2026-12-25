import type { RemoteSyncConnection } from '@/core/sync/remoteSyncConnection';
import type {
  CanonicalSyncChange,
  JoinDatasetInput,
  JoinedDeviceIdentity,
  ScoutRemoteSyncClient,
} from '@/core/sync/types';

type AdmissionOutcome = 'accept' | 'reject';

let admissionOutcome: AdmissionOutcome = 'accept';
let rejectOnlineReads = false;
let pulledChanges: CanonicalSyncChange[] = [];
let acceptedDevice: JoinedDeviceIdentity | null = null;
const joinInputs: JoinDatasetInput[] = [];

export function __setAdmissionOutcome(nextOutcome: AdmissionOutcome): void {
  admissionOutcome = nextOutcome;
}

export function __setRejectOnlineReads(nextValue: boolean): void {
  rejectOnlineReads = nextValue;
}

export function __setPulledChanges(changes: CanonicalSyncChange[]): void {
  pulledChanges = changes;
}

export function __getJoinInputs(): JoinDatasetInput[] {
  return structuredClone(joinInputs);
}

export function createScoutRemoteSyncClientForConnection(
  _connection: RemoteSyncConnection
): ScoutRemoteSyncClient {
  void _connection;
  return {
    async joinDataset(input) {
      joinInputs.push(structuredClone(input));
      if (admissionOutcome === 'reject') {
        throw new Error('Dataset join credential has been revoked.');
      }

      acceptedDevice = {
        datasetId: input.datasetId,
        deviceId: input.deviceId,
        displayName: input.deviceDisplayName,
        joinedAt: 1_000,
      };
      return structuredClone(acceptedDevice);
    },
    async provisionCleanupAuthority(input) {
      return {
        datasetId: input.datasetId,
        deviceId: input.deviceId,
        credentialId: input.credentialId,
        provisionedAt: 1_001,
      };
    },
    async deprovisionCleanupAuthority() {},
    async revokeJoinedDevice() {
      throw new Error('Device revocation is outside this interactive contract.');
    },
    async cleanupCanonicalDocuments() {
      throw new Error('Replicated cleanup is outside this interactive contract.');
    },
    async pushDocuments() {
      return { committed: [], cursor: 0 };
    },
    async pullChanges(input) {
      if (rejectOnlineReads) {
        throw new Error('The Team dataset is temporarily unavailable.');
      }
      const changes = pulledChanges.filter(change => change.cursor > input.afterCursor);
      return { changes, nextCursor: changes.at(-1)?.cursor ?? input.afterCursor, hasMore: false };
    },
    async submitRejoinRecoveryBatch() {
      throw new Error('Rejoin recovery is outside this interactive contract.');
    },
    async getSubmittedRejoinRecoveryBatch() {
      throw new Error('No submitted rejoin recovery batch exists.');
    },
    async listRejoinRecoveryBatches() {
      return [];
    },
    async previewRejoinRecoveryBatch() {
      throw new Error('No rejoin recovery batch exists.');
    },
    async reviewRejoinRecoveryBatch() {
      throw new Error('No rejoin recovery batch exists.');
    },
    async reconsiderRejectedRejoinEntries() {
      throw new Error('No rejected rejoin recovery entry exists.');
    },
    async getDatasetHealth(datasetId) {
      return {
        datasetId,
        documentCount: 1,
        deviceCount: 2,
        currentCursor: 0,
        queueHealth: { state: 'idle', pendingWrites: 0 },
        checkedAt: 1_100,
      };
    },
    async getJoinedDatasetOverview(input) {
      const currentDevice = acceptedDevice ?? {
        datasetId: input.datasetId,
        deviceId: input.deviceId,
        displayName: 'Drive Team Tablet',
        joinedAt: 1_000,
      };
      return {
        datasetId: input.datasetId,
        summary: {
          documentCount: 1,
          joinedDeviceCount: 2,
          currentCursor: 0,
          createdAt: 900,
          lastChangedAt: 1_050,
        },
        joinedDevices: [
          { deviceId: currentDevice.deviceId, displayName: currentDevice.displayName },
          { deviceId: 'lead-device', displayName: 'Lead station' },
        ],
        cleanupCapableDevices: [
          { deviceId: currentDevice.deviceId, displayName: currentDevice.displayName },
          { deviceId: 'lead-device', displayName: 'Lead station' },
        ],
        recentCleanupEvents: [],
        recentDeviceRevocationEvents: [],
        recentRestoreEvents: [],
        checkedAt: 1_100,
      };
    },
  } as ScoutRemoteSyncClient;
}
