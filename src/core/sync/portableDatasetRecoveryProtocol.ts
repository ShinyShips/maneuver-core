import { createCanonicalDocumentKey } from './canonicalDocumentIdentity';
import type {
  BackupDatasetEventRecord,
  CanonicalSyncChange,
  CanonicalSyncDocument,
  CreatePortableDatasetSnapshotServerLocalInput,
  DatasetActorIdentity,
  PortableDatasetSnapshot,
  RestoreDatasetEventRecord,
  RestorePortableDatasetSnapshotServerLocalInput,
  ServerLocalRestoreResult,
  SharedRestoreEvent,
  TeamDataset,
} from './types';

export type PortableDatasetRecoveryCurrent =
  | {
      kind: 'present';
      dataset: TeamDataset;
      cursor: number;
      documents: readonly CanonicalSyncDocument[];
    }
  | { kind: 'absent' };

type PresentPortableDatasetRecoveryCurrent = Extract<
  PortableDatasetRecoveryCurrent,
  { kind: 'present' }
>;

export interface PortableDatasetSnapshotPublication {
  snapshot: PortableDatasetSnapshot;
  event: BackupDatasetEventRecord;
}

export interface PortableDatasetRestorePublication {
  dataset: TeamDataset;
  restoredDocuments: readonly CanonicalSyncDocument[];
  changes: readonly CanonicalSyncChange[];
  cursor: number;
  event: RestoreDatasetEventRecord;
  sharedEvent: SharedRestoreEvent;
}

export interface PortableDatasetRecoverySession {
  readonly current: PortableDatasetRecoveryCurrent;
  archiveSnapshot(publication: PortableDatasetSnapshotPublication): Promise<void>;
  publishRestore(publication: PortableDatasetRestorePublication): Promise<void>;
}

export type PortableDatasetRecoverySessionIntent = 'snapshot' | 'restore';

export interface PortableDatasetRecoveryStore {
  withSession<TResult>(
    intent: PortableDatasetRecoverySessionIntent,
    datasetId: string,
    execute: (session: PortableDatasetRecoverySession) => Promise<TResult>
  ): Promise<TResult>;
  readSnapshot(datasetId: string, snapshotId: string): Promise<PortableDatasetSnapshot | undefined>;
}

export interface PortableDatasetRecoveryRuntime {
  now(): number;
  randomId(): string;
}

interface PortableDatasetRestorePlan {
  restoredDocuments: CanonicalSyncDocument[];
  changes: CanonicalSyncChange[];
  cursor: number;
  event: RestoreDatasetEventRecord;
}

export class ServerLocalRestoreFailedError extends Error {
  readonly safetySnapshotId: string;

  constructor(safetySnapshotId: string, cause: unknown) {
    super(`Server-local restore failed after safety snapshot ${safetySnapshotId} was created.`);
    this.name = 'ServerLocalRestoreFailedError';
    this.safetySnapshotId = safetySnapshotId;
    (this as Error & { cause?: unknown }).cause = cause;
  }
}

export class PortableDatasetRecoveryProtocol {
  private readonly overrideChallenges = new Map<string, string>();

  constructor(
    private readonly store: PortableDatasetRecoveryStore,
    private readonly runtime: PortableDatasetRecoveryRuntime
  ) {}

  async createSnapshot(
    input: CreatePortableDatasetSnapshotServerLocalInput
  ): Promise<PortableDatasetSnapshot> {
    return this.store.withSession('snapshot', input.datasetId, async session => {
      if (session.current.kind === 'absent') {
        throw new Error(`Remote sync dataset not found: ${input.datasetId}`);
      }
      const publication = this.createSnapshotPublication(input, session.current);
      await session.archiveSnapshot(publication);
      return publication.snapshot;
    });
  }

  async getSnapshot(datasetId: string, snapshotId: string): Promise<PortableDatasetSnapshot> {
    const snapshot = await this.store.readSnapshot(datasetId, snapshotId);
    if (!snapshot) {
      throw new Error(`Portable dataset snapshot not found: ${snapshotId}`);
    }
    assertPortableDatasetSnapshotMatchesDataset(snapshot, datasetId);
    if (snapshot.snapshotId !== snapshotId) {
      throw new Error(`Portable dataset snapshot identity does not match ${snapshotId}.`);
    }
    return structuredClone(snapshot);
  }

  async restore(
    input: RestorePortableDatasetSnapshotServerLocalInput
  ): Promise<ServerLocalRestoreResult> {
    return this.store.withSession('restore', input.datasetId, async session => {
      const requiredDatasetName =
        session.current.kind === 'present'
          ? session.current.dataset.displayName
          : input.snapshot.dataset.displayName;
      if (!input.warningAccepted || input.typedDatasetName !== requiredDatasetName) {
        return { status: 'confirmation-required', requiredDatasetName };
      }
      assertPortableDatasetSnapshotMatchesDataset(input.snapshot, input.datasetId);

      let safetySnapshot: PortableDatasetSnapshot | undefined;
      if (session.current.kind === 'present') {
        const safetyPublication = this.createSnapshotPublication(
          {
            datasetId: input.datasetId,
            actorDeviceId: input.actorDeviceId,
            actorDisplayName: input.actorDisplayName,
            snapshotLabel: `Pre-restore safety snapshot for ${input.snapshot.snapshotLabel}`,
          },
          session.current
        );
        safetySnapshot = safetyPublication.snapshot;
        try {
          await session.archiveSnapshot(safetyPublication);
        } catch (error) {
          safetySnapshot = undefined;
          const challengeKey = `${input.datasetId}:${input.snapshot.snapshotId}`;
          const existingChallenge = this.overrideChallenges.get(challengeKey);
          if (!input.emergencyOverrideToken || input.emergencyOverrideToken !== existingChallenge) {
            const emergencyOverrideToken = this.runtime.randomId();
            this.overrideChallenges.set(challengeKey, emergencyOverrideToken);
            return {
              status: 'emergency-override-required',
              safetySnapshotError:
                error instanceof Error ? error.message : 'Pre-restore safety snapshot failed.',
              emergencyOverrideToken,
            };
          }
        }
      }

      try {
        const plan = createPortableDatasetRestorePlan({
          datasetId: input.datasetId,
          snapshot: input.snapshot,
          currentDocuments:
            session.current.kind === 'present' ? [...session.current.documents] : [],
          currentCursor: session.current.kind === 'present' ? session.current.cursor : 0,
          actorDeviceId: input.actorDeviceId,
          actorDisplayName: input.actorDisplayName,
          occurredAt: this.runtime.now(),
          eventId: this.runtime.randomId(),
          ...(input.reason === undefined ? {} : { reason: input.reason }),
        });
        const sharedEvent: SharedRestoreEvent = {
          eventId: plan.event.eventId,
          actorDeviceId: plan.event.actorDeviceId,
          actorDisplayName: plan.event.actorDisplayName,
          occurredAt: plan.event.occurredAt,
          snapshotId: plan.event.snapshotId,
          snapshotLabel: plan.event.snapshotLabel,
          ...(plan.event.reason === undefined ? {} : { reason: plan.event.reason }),
        };
        await session.publishRestore({
          dataset: structuredClone(input.snapshot.dataset),
          restoredDocuments: plan.restoredDocuments,
          changes: plan.changes,
          cursor: plan.cursor,
          event: plan.event,
          sharedEvent,
        });
        this.overrideChallenges.delete(`${input.datasetId}:${input.snapshot.snapshotId}`);
        return {
          status: 'restored',
          restoredDocuments: plan.restoredDocuments.map(document => structuredClone(document)),
          cursor: plan.cursor,
          event: structuredClone(plan.event),
          safetySnapshot,
        };
      } catch (error) {
        if (safetySnapshot) {
          throw new ServerLocalRestoreFailedError(safetySnapshot.snapshotId, error);
        }
        throw error;
      }
    });
  }

  private createSnapshotPublication(
    input: CreatePortableDatasetSnapshotServerLocalInput,
    current: PresentPortableDatasetRecoveryCurrent
  ): PortableDatasetSnapshotPublication {
    const createdAt = this.runtime.now();
    const snapshot: PortableDatasetSnapshot = {
      protocolVersion: 1,
      snapshotId: this.runtime.randomId(),
      snapshotLabel: input.snapshotLabel,
      createdAt,
      createdBy: {
        actorDeviceId: input.actorDeviceId,
        actorDisplayName: input.actorDisplayName,
      },
      dataset: structuredClone(current.dataset),
      cursor: current.cursor,
      documents: [...current.documents]
        .sort((left, right) =>
          createCanonicalDocumentKey(left.documentType, left.documentId).localeCompare(
            createCanonicalDocumentKey(right.documentType, right.documentId)
          )
        )
        .map(document => structuredClone(document)),
    };
    return {
      snapshot,
      event: {
        datasetId: input.datasetId,
        eventId: this.runtime.randomId(),
        eventType: 'backup',
        actorDeviceId: input.actorDeviceId,
        actorDisplayName: input.actorDisplayName,
        occurredAt: createdAt,
        snapshotId: snapshot.snapshotId,
        snapshotLabel: snapshot.snapshotLabel,
      },
    };
  }
}

function assertPortableDatasetSnapshotMatchesDataset(
  snapshot: PortableDatasetSnapshot,
  datasetId: string
): void {
  const documentKeys = new Set<string>();
  const hasInvalidDocument = snapshot.documents.some(document => {
    const key = createCanonicalDocumentKey(document.documentType, document.documentId);
    const duplicate = documentKeys.has(key);
    documentKeys.add(key);
    return document.datasetId !== datasetId || duplicate;
  });
  if (
    snapshot.protocolVersion !== 1 ||
    snapshot.dataset.datasetId !== datasetId ||
    hasInvalidDocument
  ) {
    throw new Error('Portable dataset snapshot does not match the target Team dataset.');
  }
}

function createPortableDatasetRestorePlan(
  input: DatasetActorIdentity & {
    datasetId: string;
    snapshot: PortableDatasetSnapshot;
    currentDocuments: CanonicalSyncDocument[];
    currentCursor: number;
    occurredAt: number;
    eventId: string;
    reason?: string;
  }
): PortableDatasetRestorePlan {
  assertPortableDatasetSnapshotMatchesDataset(input.snapshot, input.datasetId);
  const currentDocuments = new Map(
    input.currentDocuments.map(document => [
      createCanonicalDocumentKey(document.documentType, document.documentId),
      document,
    ])
  );
  const desiredDocuments = new Map(
    input.snapshot.documents.map(document => [
      createCanonicalDocumentKey(document.documentType, document.documentId),
      document,
    ])
  );
  const documentKeys = [
    ...new Set([...currentDocuments.keys(), ...desiredDocuments.keys()]),
  ].sort();
  const restoredDocuments: CanonicalSyncDocument[] = [];
  const changes: CanonicalSyncChange[] = [];
  let cursor = input.currentCursor;

  for (const documentKey of documentKeys) {
    const current = currentDocuments.get(documentKey);
    const desired = desiredDocuments.get(documentKey);
    const source = desired ?? current;
    if (!source) {
      continue;
    }
    const document: CanonicalSyncDocument = {
      ...structuredClone(source),
      datasetId: input.datasetId,
      revision: (current?.revision ?? 0) + 1,
      updatedAt: input.occurredAt,
      updatedByDeviceId: input.actorDeviceId,
      tombstone: desired?.tombstone ?? true,
    };
    cursor += 1;
    restoredDocuments.push(document);
    changes.push({
      datasetId: input.datasetId,
      cursor,
      documentId: document.documentId,
      documentType: document.documentType,
      revision: document.revision,
      changedAt: input.occurredAt,
      operation: document.tombstone ? 'tombstone' : 'upsert',
      document,
    });
  }

  return {
    restoredDocuments,
    changes,
    cursor,
    event: {
      datasetId: input.datasetId,
      eventId: input.eventId,
      eventType: 'restore',
      actorDeviceId: input.actorDeviceId,
      actorDisplayName: input.actorDisplayName,
      occurredAt: input.occurredAt,
      snapshotId: input.snapshot.snapshotId,
      snapshotLabel: input.snapshot.snapshotLabel,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
    },
  };
}
