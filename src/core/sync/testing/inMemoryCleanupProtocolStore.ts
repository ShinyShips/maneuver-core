import { createCanonicalDocumentKey } from '../canonicalDocumentIdentity';
import type { CleanupCapabilityProjection } from '../datasetOverview';
import type {
  CleanupAuthorityProvisioningRequest,
  CleanupProtocolStore,
  CleanupProtocolTransactionDecider,
  CleanupProtocolTransactionRequest,
  StoredCleanupCredential,
} from '../officialSyncProtocol';
import type {
  CanonicalSyncChange,
  CanonicalSyncDocument,
  CleanupDatasetEventRecord,
  DatasetEventRecord,
  DeviceRevocationDatasetEventRecord,
  JoinedDeviceIdentity,
} from '../types';
import type { InMemoryStoredCredential } from './inMemoryTeamDatasetMembershipStore';

export interface InMemoryCleanupProtocolDataset {
  credentials: Map<string, InMemoryStoredCredential>;
  devices: Map<string, JoinedDeviceIdentity>;
  cleanupCapabilities: Map<string, CleanupCapabilityProjection>;
  currentDocuments: Map<string, CanonicalSyncDocument>;
  changes: CanonicalSyncChange[];
  events: DatasetEventRecord[];
  sharedCleanupEvents: CleanupDatasetEventRecord[];
  sharedDeviceRevocationEvents: DeviceRevocationDatasetEventRecord[];
  cursor: number;
}

export interface InMemoryCleanupProtocolStoreOptions {
  loadDataset(datasetId: string): InMemoryCleanupProtocolDataset | undefined;
  now?: () => number;
}

export class InMemoryCleanupProtocolStore implements CleanupProtocolStore {
  private readonly now: () => number;

  constructor(private readonly options: InMemoryCleanupProtocolStoreOptions) {
    this.now = options.now ?? Date.now;
  }

  async createCredential(credential: StoredCleanupCredential): Promise<void> {
    const dataset = this.requireDataset(credential.datasetId);
    dataset.credentials.set(credential.credentialId, structuredClone(credential));
  }

  async provisionAuthority(request: CleanupAuthorityProvisioningRequest): Promise<void> {
    const dataset = this.requireDataset(request.datasetId);
    const device = dataset.devices.get(request.deviceId);
    if (!device) {
      throw new Error(`Remote sync device is not joined to dataset ${request.datasetId}.`);
    }
    if (device.revokedAt !== undefined) {
      throw new Error(`Remote sync device has been revoked for dataset ${request.datasetId}.`);
    }

    const credential = dataset.credentials.get(request.claim.credentialId);
    if (!credential || credential.credentialKind !== 'cleanup') {
      throw new Error('Cleanup credential not found.');
    }
    if (credential.revokedAt !== undefined) {
      throw new Error('Cleanup credential has been revoked.');
    }
    if (credential.expiresAt !== undefined && credential.expiresAt <= this.now()) {
      throw new Error('Cleanup credential has expired.');
    }
    if (credential.secret !== request.claim.credentialSecret) {
      throw new Error('Cleanup credential secret does not match.');
    }
    if (credential.expiresAt !== request.claim.expiresAt) {
      throw new Error('Cleanup credential expiry does not match.');
    }

    dataset.cleanupCapabilities.set(request.deviceId, structuredClone(request.capability));
  }

  async deprovisionAuthority(datasetId: string, deviceId: string): Promise<void> {
    const dataset = this.requireDataset(datasetId);
    dataset.cleanupCapabilities.delete(deviceId);
  }

  async withTransaction<TResult>(
    request: CleanupProtocolTransactionRequest,
    decide: CleanupProtocolTransactionDecider<TResult>
  ): Promise<TResult> {
    const dataset = this.requireDataset(request.datasetId);
    const plan = decide({
      authorizationDevice:
        request.authorizationDeviceId === undefined
          ? undefined
          : dataset.devices.get(request.authorizationDeviceId),
      authorizationCapability:
        request.authorizationDeviceId === undefined
          ? undefined
          : [...dataset.cleanupCapabilities.values()].find(
              capability => capability.deviceId === request.authorizationDeviceId
            ),
      targetDevice:
        request.targetDeviceId === undefined
          ? undefined
          : dataset.devices.get(request.targetDeviceId),
      currentCursor: dataset.cursor,
      candidates: (request.targets ?? []).map(target => ({
        target,
        document: dataset.currentDocuments.get(
          createCanonicalDocumentKey(target.documentType, target.documentId)
        ),
      })),
    });

    for (const device of plan.devicesToWrite) {
      dataset.devices.set(device.deviceId, structuredClone(device));
    }
    for (const deviceId of plan.cleanupAuthorityDeviceIdsToClear) {
      await this.deprovisionAuthority(request.datasetId, deviceId);
    }
    for (const document of plan.documentsToWrite) {
      dataset.currentDocuments.set(
        createCanonicalDocumentKey(document.documentType, document.documentId),
        structuredClone(document)
      );
    }
    dataset.changes.push(...structuredClone(plan.changesToAppend));
    if (plan.nextCursor !== undefined) {
      dataset.cursor = plan.nextCursor;
    }
    if (plan.event) {
      dataset.events.push(structuredClone(plan.event));
      if (plan.event.eventType === 'cleanup') {
        dataset.sharedCleanupEvents.push(structuredClone(plan.event));
      } else {
        dataset.sharedDeviceRevocationEvents.push(structuredClone(plan.event));
      }
    }
    return structuredClone(plan.result);
  }

  private requireDataset(datasetId: string): InMemoryCleanupProtocolDataset {
    const dataset = this.options.loadDataset(datasetId);
    if (!dataset) {
      throw new Error(`Remote sync dataset not found: ${datasetId}`);
    }
    return dataset;
  }
}
