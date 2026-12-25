import { createCanonicalDocumentKey } from '../canonicalDocumentIdentity';
import type {
  CanonicalDocumentCommitDecider,
  CanonicalDocumentCommitRequest,
  CanonicalDocumentCommitStore,
} from '../officialSyncProtocol';
import type {
  CanonicalSyncChange,
  CanonicalSyncDocument,
  JoinedDeviceIdentity,
  PushDocumentsResult,
} from '../types';

export interface InMemoryCanonicalDocumentCommitDataset {
  currentDocuments: Map<string, CanonicalSyncDocument>;
  changes: CanonicalSyncChange[];
  devices: Map<string, JoinedDeviceIdentity>;
  cursor: number;
}

export class InMemoryCanonicalDocumentCommitStore implements CanonicalDocumentCommitStore {
  constructor(
    private readonly loadDataset: (datasetId: string) => InMemoryCanonicalDocumentCommitDataset
  ) {}

  async withTransaction<TPayload = unknown>(
    request: CanonicalDocumentCommitRequest,
    decide: CanonicalDocumentCommitDecider<TPayload>
  ): Promise<PushDocumentsResult<TPayload>> {
    const dataset = this.loadDataset(request.datasetId);
    const plan = decide({
      device: dataset.devices.get(request.deviceId),
      cursor: dataset.cursor,
      existingDocuments: request.targets.map(target =>
        dataset.currentDocuments.get(
          createCanonicalDocumentKey(target.documentType, target.documentId)
        ) as CanonicalSyncDocument<TPayload> | undefined
      ),
    });

    for (const document of plan.documentsToWrite) {
      dataset.currentDocuments.set(
        createCanonicalDocumentKey(document.documentType, document.documentId),
        structuredClone(document) as CanonicalSyncDocument
      );
    }
    dataset.changes.push(
      ...(structuredClone(plan.changesToAppend) as CanonicalSyncChange[])
    );
    dataset.cursor = plan.nextCursor;

    return structuredClone(plan.result);
  }
}
