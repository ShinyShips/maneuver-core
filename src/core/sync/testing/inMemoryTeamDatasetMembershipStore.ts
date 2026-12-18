import type {
  StoredJoinCredential,
  TeamDatasetMembershipDecider,
  TeamDatasetMembershipStore,
  TeamDatasetMembershipTransactionRequest,
} from '../officialSyncProtocol';
import type {
  DatasetCleanupCredential,
  DatasetEventRecord,
  DatasetJoinCredential,
  JoinedDeviceIdentity,
  TeamDataset,
} from '../types';

export type InMemoryStoredCredential = (DatasetJoinCredential | DatasetCleanupCredential) & {
  createdByDeviceId: string;
};

export interface InMemoryTeamDatasetMembershipState {
  dataset: TeamDataset;
  credentials: Map<string, InMemoryStoredCredential>;
  devices: Map<string, JoinedDeviceIdentity>;
}

export interface InMemoryTeamDatasetMembershipStoreOptions {
  loadDataset(datasetId: string): InMemoryTeamDatasetMembershipState | undefined;
  createDataset(dataset: TeamDataset): void;
  clearCleanupAuthority(datasetId: string, deviceIds: string[]): void;
  recordDatasetEvent(datasetId: string, event: DatasetEventRecord): void;
}

export class InMemoryTeamDatasetMembershipStore implements TeamDatasetMembershipStore {
  constructor(private readonly options: InMemoryTeamDatasetMembershipStoreOptions) {}

  async createDataset(dataset: TeamDataset): Promise<void> {
    this.options.createDataset(structuredClone(dataset));
  }

  async withTransaction<TResult>(
    request: TeamDatasetMembershipTransactionRequest,
    decide: TeamDatasetMembershipDecider<TResult>
  ): Promise<TResult> {
    const state = this.options.loadDataset(request.datasetId);
    const plan = decide({
      dataset: state?.dataset,
      credentials: selectJoinCredentials(state, request.credentialIds),
      devices: selectDevices(state, request.deviceIds),
    });

    if (!state) {
      throw new Error(`Remote sync dataset not found: ${request.datasetId}`);
    }
    applyMembershipPlan(state, plan);
    this.options.clearCleanupAuthority(
      request.datasetId,
      plan.cleanupAuthorityDeviceIdsToClear
    );
    return structuredClone(plan.result);
  }

  async withGlobalRejoinReset<TResult>(
    datasetId: string,
    decide: TeamDatasetMembershipDecider<TResult>
  ): Promise<TResult> {
    const state = this.options.loadDataset(datasetId);
    const plan = decide({
      dataset: state?.dataset,
      credentials: selectJoinCredentials(state),
      devices: selectDevices(state),
    });

    if (!state) {
      throw new Error(`Remote sync dataset not found: ${datasetId}`);
    }
    applyMembershipPlan(state, plan);
    this.options.clearCleanupAuthority(datasetId, plan.cleanupAuthorityDeviceIdsToClear);
    if (plan.event) this.options.recordDatasetEvent(datasetId, structuredClone(plan.event));
    return structuredClone(plan.result);
  }
}

function selectJoinCredentials(
  state: InMemoryTeamDatasetMembershipState | undefined,
  credentialIds?: string[]
): Map<string, StoredJoinCredential> {
  const credentials = new Map<string, StoredJoinCredential>();
  const candidates = credentialIds
    ? credentialIds.map(credentialId => state?.credentials.get(credentialId))
    : [...(state?.credentials.values() ?? [])];

  for (const credential of candidates) {
    if (credential?.credentialKind === 'join') {
      credentials.set(credential.credentialId, credential);
    }
  }
  return credentials;
}

function selectDevices(
  state: InMemoryTeamDatasetMembershipState | undefined,
  deviceIds?: string[]
): Map<string, JoinedDeviceIdentity> {
  const devices = new Map<string, JoinedDeviceIdentity>();
  const candidates = deviceIds
    ? deviceIds.map(deviceId => state?.devices.get(deviceId))
    : [...(state?.devices.values() ?? [])];

  for (const device of candidates) {
    if (device) {
      devices.set(device.deviceId, device);
    }
  }
  return devices;
}

function applyMembershipPlan<TResult>(
  state: InMemoryTeamDatasetMembershipState,
  plan: ReturnType<TeamDatasetMembershipDecider<TResult>>
): void {
  for (const credential of plan.credentialsToWrite) {
    state.credentials.set(credential.credentialId, structuredClone(credential));
  }
  for (const device of plan.devicesToWrite) {
    state.devices.set(device.deviceId, structuredClone(device));
  }
}
