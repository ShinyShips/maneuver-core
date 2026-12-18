import type {
  BackupDatasetEventRecord,
  PortableDatasetSnapshot,
  PortableDatasetSnapshotSummary,
} from '../types';

export interface ServerLocalSnapshotArchivePublication {
  snapshot: PortableDatasetSnapshot;
  event: BackupDatasetEventRecord;
}

export interface ServerLocalSnapshotArchiveReceipt {
  datasetId: string;
  snapshotId: string;
  eventId: string;
}

export interface ServerLocalSnapshotStore {
  stage(
    publication: ServerLocalSnapshotArchivePublication
  ): Promise<ServerLocalSnapshotArchiveReceipt>;
  complete(receipt: ServerLocalSnapshotArchiveReceipt): Promise<void>;
  listPending(
    datasetId: string
  ): Promise<readonly ServerLocalSnapshotArchivePublication[]>;
  list(datasetId: string): Promise<readonly PortableDatasetSnapshotSummary[]>;
  get(datasetId: string, snapshotId: string): Promise<PortableDatasetSnapshot | undefined>;
}
