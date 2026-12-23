import { createCanonicalDocumentKey } from './canonicalDocumentIdentity';
import {
  assertPortableDatasetSnapshotIdentity,
  assertPortableDatasetSnapshotSize,
  decodePortableDatasetSnapshot,
} from './portableDatasetSnapshot';
import type {
  BackupDatasetEventRecord,
  CanonicalSyncChange,
  CanonicalSyncDocument,
  CreatePortableDatasetSnapshotServerLocalInput,
  DatasetActorIdentity,
  PortableDatasetSnapshot,
  PortableDatasetSnapshotSummary,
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
  | {
      kind: 'partial';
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
  listSnapshots(datasetId: string): Promise<readonly PortableDatasetSnapshotSummary[]>;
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

const EMERGENCY_OVERRIDE_TTL_MS = 5 * 60 * 1_000;
const MAX_ACTIVE_EMERGENCY_OVERRIDE_CHALLENGES = 128;

interface EmergencyOverrideChallenge {
  token: string;
  contextDigest: string;
  createdAt: number;
  expiresAt: number;
}

export class PortableDatasetRecoveryProtocol {
  private readonly overrideChallenges = new Map<string, EmergencyOverrideChallenge>();

  constructor(
    private readonly store: PortableDatasetRecoveryStore,
    private readonly runtime: PortableDatasetRecoveryRuntime
  ) {}

  async createSnapshot(
    input: CreatePortableDatasetSnapshotServerLocalInput
  ): Promise<PortableDatasetSnapshot> {
    return this.store.withSession('snapshot', input.datasetId, async session => {
      if (session.current.kind !== 'present') {
        throw new Error(`Remote sync dataset not found: ${input.datasetId}`);
      }
      const publication = this.createSnapshotPublication(input, session.current);
      assertPortableDatasetSnapshotSize(publication.snapshot);
      await session.archiveSnapshot(publication);
      return publication.snapshot;
    });
  }

  async getSnapshot(datasetId: string, snapshotId: string): Promise<PortableDatasetSnapshot> {
    const snapshot = await this.store.readSnapshot(datasetId, snapshotId);
    if (!snapshot) {
      throw new Error(`Portable dataset snapshot not found: ${snapshotId}`);
    }
    assertPortableDatasetSnapshotIdentity(snapshot, datasetId, snapshotId);
    return decodePortableDatasetSnapshot(snapshot);
  }

  async listSnapshots(datasetId: string): Promise<PortableDatasetSnapshotSummary[]> {
    const snapshots = await this.store.listSnapshots(datasetId);
    return snapshots
      .map(snapshot => {
        if (snapshot.datasetId !== datasetId) {
          throw new Error('Portable dataset snapshot summary belongs to another Team dataset.');
        }
        return structuredClone(snapshot);
      })
      .sort(
        (left, right) =>
          right.createdAt - left.createdAt || left.snapshotId.localeCompare(right.snapshotId)
      );
  }

  async restore(
    input: RestorePortableDatasetSnapshotServerLocalInput
  ): Promise<ServerLocalRestoreResult> {
    assertPortableDatasetSnapshotIdentity(input.snapshot, input.datasetId);
    return this.store.withSession('restore', input.datasetId, async session => {
      const requiredDatasetName =
        session.current.kind === 'present'
          ? session.current.dataset.displayName
          : input.snapshot.dataset.displayName;
      if (!input.warningAccepted || input.typedDatasetName !== requiredDatasetName) {
        return { status: 'confirmation-required', requiredDatasetName };
      }
      const reason = normalizeOptionalRecoveryReason(input.reason);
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
          this.overrideChallenges.delete(input.datasetId);
        } catch (error) {
          safetySnapshot = undefined;
          const challengeNow = this.runtime.now();
          const contextDigest = await createEmergencyOverrideContextDigest({
            datasetId: input.datasetId,
            snapshot: input.snapshot,
            current: session.current,
            actorDeviceId: input.actorDeviceId,
            actorDisplayName: input.actorDisplayName,
            typedDatasetName: input.typedDatasetName,
            reason,
          });
          const existingChallenge = this.overrideChallenges.get(input.datasetId);
          const overrideAccepted =
            input.emergencyOverrideToken !== undefined &&
            existingChallenge !== undefined &&
            existingChallenge.expiresAt > challengeNow &&
            existingChallenge.contextDigest === contextDigest &&
            existingChallenge.token === input.emergencyOverrideToken;
          if (!overrideAccepted) {
            const challenge = this.issueEmergencyOverrideChallenge(
              input.datasetId,
              contextDigest,
              challengeNow
            );
            return {
              status: 'emergency-override-required',
              safetySnapshotError:
                error instanceof Error ? error.message : 'Pre-restore safety snapshot failed.',
              emergencyOverrideToken: challenge.token,
              emergencyOverrideExpiresAt: challenge.expiresAt,
            };
          }

          // Consume before any restore publication begins. A failed publication
          // therefore cannot leave a replayable destructive capability behind.
          this.overrideChallenges.delete(input.datasetId);
        }
      } else {
        this.overrideChallenges.delete(input.datasetId);
      }

      try {
        const plan = createPortableDatasetRestorePlan({
          datasetId: input.datasetId,
          snapshot: input.snapshot,
          currentDocuments:
            session.current.kind === 'absent' ? [] : [...session.current.documents],
          currentCursor: session.current.kind === 'absent' ? 0 : session.current.cursor,
          actorDeviceId: input.actorDeviceId,
          actorDisplayName: input.actorDisplayName,
          occurredAt: this.runtime.now(),
          eventId: this.runtime.randomId(),
          ...(reason === undefined ? {} : { reason }),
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
        this.overrideChallenges.delete(input.datasetId);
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

  private issueEmergencyOverrideChallenge(
    datasetId: string,
    contextDigest: string,
    now: number
  ): EmergencyOverrideChallenge {
    for (const [existingDatasetId, challenge] of this.overrideChallenges) {
      if (challenge.expiresAt <= now) {
        this.overrideChallenges.delete(existingDatasetId);
      }
    }
    while (this.overrideChallenges.size >= MAX_ACTIVE_EMERGENCY_OVERRIDE_CHALLENGES) {
      const oldest = [...this.overrideChallenges.entries()].sort(
        ([leftDatasetId, left], [rightDatasetId, right]) =>
          left.createdAt - right.createdAt || leftDatasetId.localeCompare(rightDatasetId)
      )[0];
      if (!oldest) break;
      this.overrideChallenges.delete(oldest[0]);
    }

    const challenge: EmergencyOverrideChallenge = {
      token: this.runtime.randomId(),
      contextDigest,
      createdAt: now,
      expiresAt: now + EMERGENCY_OVERRIDE_TTL_MS,
    };
    this.overrideChallenges.set(datasetId, challenge);
    return challenge;
  }
}

async function createEmergencyOverrideContextDigest(input: {
  datasetId: string;
  snapshot: PortableDatasetSnapshot;
  current: PortableDatasetRecoveryCurrent;
  actorDeviceId: string;
  actorDisplayName: string;
  typedDatasetName: string;
  reason?: string;
}): Promise<string> {
  const current =
    input.current.kind === 'present'
      ? {
          kind: input.current.kind,
          dataset: input.current.dataset,
          cursor: input.current.cursor,
          documents: sortCanonicalDocuments(input.current.documents),
        }
      : input.current.kind === 'partial'
        ? {
            kind: input.current.kind,
            cursor: input.current.cursor,
            documents: sortCanonicalDocuments(input.current.documents),
          }
        : { kind: input.current.kind };
  const serialized = stableJsonStringify({
    datasetId: input.datasetId,
    snapshot: input.snapshot,
    current,
    actor: {
      actorDeviceId: input.actorDeviceId,
      actorDisplayName: input.actorDisplayName,
    },
    typedDatasetName: input.typedDatasetName,
    reason: input.reason ?? null,
  });
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(serialized)
  );
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function sortCanonicalDocuments(
  documents: readonly CanonicalSyncDocument[]
): CanonicalSyncDocument[] {
  return [...documents].sort((left, right) =>
    createCanonicalDocumentKey(left.documentType, left.documentId).localeCompare(
      createCanonicalDocumentKey(right.documentType, right.documentId)
    )
  );
}

export function stableJsonStringify(value: unknown): string {
  const normalize = (child: unknown): unknown => {
    if (Array.isArray(child)) return child.map(normalize);
    if (typeof child !== 'object' || child === null) return child;
    return Object.fromEntries(
      Object.entries(child as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nested]) => [key, normalize(nested)])
    );
  };
  return JSON.stringify(normalize(value));
}

function normalizeOptionalRecoveryReason(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

export function createPortableDatasetRestorePlan(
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
  assertPortableDatasetSnapshotIdentity(input.snapshot, input.datasetId);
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
      payload: !desired || desired.tombstone ? null : structuredClone(desired.payload),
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
      authoritativeReplacement: { kind: 'restore', sourceId: input.eventId },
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
