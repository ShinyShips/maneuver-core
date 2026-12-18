import { createCanonicalDocumentKey } from '../canonicalDocumentIdentity';
import type {
  PortableDatasetRecoverySession,
  PortableDatasetRecoverySessionIntent,
  PortableDatasetRecoveryStore,
} from '../portableDatasetRecoveryProtocol';
import type {
  CanonicalSyncChange,
  CanonicalSyncDocument,
  DatasetEventRecord,
  PortableDatasetSnapshot,
  SharedRestoreEvent,
  TeamDataset,
} from '../types';
import { summarizePortableDatasetSnapshot } from '../portableDatasetSnapshot';

export interface InMemoryPortableDatasetRecoveryState {
  dataset: TeamDataset;
  currentDocuments: Map<string, CanonicalSyncDocument>;
  changes: CanonicalSyncChange[];
  events: DatasetEventRecord[];
  sharedRestoreEvents: SharedRestoreEvent[];
  snapshots: Map<string, PortableDatasetSnapshot>;
  cursor: number;
}

export interface InMemoryPortableDatasetRecoveryStoreOptions {
  loadDataset(datasetId: string): InMemoryPortableDatasetRecoveryState | undefined;
  createDataset(dataset: TeamDataset): InMemoryPortableDatasetRecoveryState;
}

export class InMemoryPortableDatasetRecoveryStore implements PortableDatasetRecoveryStore {
  private readonly sessionTails = new Map<string, Promise<void>>();

  constructor(private readonly options: InMemoryPortableDatasetRecoveryStoreOptions) {}

  async withSession<TResult>(
    _intent: PortableDatasetRecoverySessionIntent,
    datasetId: string,
    execute: (session: PortableDatasetRecoverySession) => Promise<TResult>
  ): Promise<TResult> {
    const precedingSession = this.sessionTails.get(datasetId) ?? Promise.resolve();
    let releaseSession!: () => void;
    const sessionGate = new Promise<void>(resolve => {
      releaseSession = resolve;
    });
    const sessionTail = precedingSession.then(() => sessionGate);
    this.sessionTails.set(datasetId, sessionTail);
    await precedingSession;

    try {
      const initialState = this.options.loadDataset(datasetId);
      return await execute({
        current: initialState
          ? {
              kind: 'present',
              dataset: structuredClone(initialState.dataset),
              cursor: initialState.cursor,
              documents: [...initialState.currentDocuments.values()].map(document =>
                structuredClone(document)
              ),
            }
          : { kind: 'absent' },
        archiveSnapshot: async publication => {
          const state = this.options.loadDataset(datasetId);
          if (!state) {
            throw new Error(`Remote sync dataset not found: ${datasetId}`);
          }
          state.snapshots.set(
            publication.snapshot.snapshotId,
            structuredClone(publication.snapshot)
          );
          state.events.push(structuredClone(publication.event));
        },
        publishRestore: async publication => {
          const state =
            this.options.loadDataset(datasetId) ??
            this.options.createDataset(structuredClone(publication.dataset));
          for (const document of publication.restoredDocuments) {
            state.currentDocuments.set(
              createCanonicalDocumentKey(document.documentType, document.documentId),
              structuredClone(document)
            );
          }
          state.changes.push(...structuredClone(publication.changes));
          state.cursor = publication.cursor;
          state.dataset = structuredClone(publication.dataset);
          state.events.push(structuredClone(publication.event));
          state.sharedRestoreEvents.push(structuredClone(publication.sharedEvent));
        },
      });
    } finally {
      releaseSession();
      if (this.sessionTails.get(datasetId) === sessionTail) {
        this.sessionTails.delete(datasetId);
      }
    }
  }

  async readSnapshot(
    datasetId: string,
    snapshotId: string
  ): Promise<PortableDatasetSnapshot | undefined> {
    const snapshot = this.options.loadDataset(datasetId)?.snapshots.get(snapshotId);
    return snapshot ? structuredClone(snapshot) : undefined;
  }

  async listSnapshots(datasetId: string) {
    return [...(this.options.loadDataset(datasetId)?.snapshots.values() ?? [])].map(snapshot =>
      summarizePortableDatasetSnapshot(snapshot)
    );
  }
}
