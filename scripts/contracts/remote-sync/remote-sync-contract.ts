import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  installBrowserTestEnvironment,
  MemoryStorage,
} from '../../remote-sync-test-browser-env.mjs';
import {
  createCanonicalDocumentIdentity,
  createInMemoryRemoteSyncAdapter,
  createJoinDatasetInput,
  createRemoteSyncConnection,
  createScoutingDataExport,
  createScopedOnlineExportSelection,
  canonicalDocumentQueue,
  configureScoutProfileSyncPort,
  getEventSyncScope,
  getScopedOnlineExportDefault,
  loadPendingScoutNameCollisions,
  loadRejectedRejoinRecoveryEntries,
  loadRemoteSyncConnection,
  parseDatasetCleanupProvisioningArtifact,
  preparePostRejoinRecoveryBatch,
  prepareRejectedRejoinRecoveryEntries,
  readScopedOnlineScoutingEntries,
  resolveScoutNameCollision,
  reconcileScoutProfile,
  saveRemoteSyncConnection,
  submitPostRejoinRecoveryBatch,
  syncScoutingEntries,
  refreshPostRejoinRecoveryBatchStatus,
  updateEventSyncScope,
} from '@/core/sync';
import { inspectScoutNameCollision } from '@/core/sync/canonicalDocumentIdentity';
import { reconcileCanonicalDocumentCandidate } from '@/core/sync/canonicalDocumentReconciliation';
import { createScoutingEntrySyncDocumentCandidate } from '@/core/sync/scoutingEntryDocuments';
import { disconnectRemoteSyncDeviceIfRevoked } from '@/core/sync/remoteSyncRevocation';
import { RemoteSyncDeviceRevokedError } from '@/core/sync/remoteSyncErrors';
import {
  createScoutProfileSyncDocumentCandidate,
  type ScoutProfileSyncPayload,
} from '@/core/sync/scoutProfileDocuments';
import {
  __getRemoteSyncContractEntry,
  __resetRemoteSyncContractDb,
  __useRemoteSyncContractDbClient,
  deleteScoutingEntry,
  saveScoutingEntry,
} from '@/core/db/database';
import type { DatasetJoinInvitation, ScoutRemoteSyncClient } from '@/core/sync';
import { createFirebaseBackendConnection } from '@/core/sync/firebase/firebaseArtifactCodec';
import { firebaseSupportedRemoteSyncBackend } from '@/core/sync/firebase/firebaseSupportedBackend';
import { configureSupportedRemoteSyncBackend } from '@/core/sync/supportedRemoteSyncBackend';
import type { ScoutingEntryBase } from '@/core/types/scouting-entry';
import { JoinedDatasetOverviewPanel } from '@/core/components/remote-sync/JoinedDatasetOverviewPanel';
import { PostRejoinRecoveryPanel } from '@/core/components/remote-sync/PostRejoinRecoveryPanel';
import { ScoutingExportScopePanel } from '@/core/components/data-transfer/ScoutingExportScopePanel';
import { handleScoutingDataUpload } from '@/core/lib/uploadHandlers/scoutingDataUploadHandler';
import { usePeerTransferPush } from '@/core/hooks/usePeerTransferPush';
import {
  createInMemoryScoutProfileSyncPort,
  type InMemoryScoutProfileSyncPort,
} from '@/core/sync/testing/inMemoryScoutProfileSyncPort';
import { MATCH_UPLOAD_BATCH_SIZE } from '@/core/sync/matchUpload';

const browserStores = new Map<string, MemoryStorage>();
const scoutProfilePorts = new Map<string, InMemoryScoutProfileSyncPort>();
let activeScoutProfilePort: InMemoryScoutProfileSyncPort | undefined;

configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);

function requireActiveScoutProfilePort(): InMemoryScoutProfileSyncPort {
  if (!activeScoutProfilePort) {
    throw new Error('Remote sync contract Scout-profile port is not active.');
  }
  return activeScoutProfilePort;
}

function activateClient(clientId: string): void {
  __useRemoteSyncContractDbClient(clientId);

  let storage = browserStores.get(clientId);

  if (!storage) {
    storage = new MemoryStorage();
    browserStores.set(clientId, storage);
  }

  installBrowserTestEnvironment(storage);
  let scoutProfilePort = scoutProfilePorts.get(clientId);
  if (!scoutProfilePort) {
    scoutProfilePort = createInMemoryScoutProfileSyncPort();
    scoutProfilePorts.set(clientId, scoutProfilePort);
  }
  activeScoutProfilePort = scoutProfilePort;
  configureScoutProfileSyncPort(scoutProfilePort);
}

function scoutingEntry(overrides: Partial<ScoutingEntryBase<Record<string, unknown>>> = {}) {
  return {
    id: '2026miket::qm1::3314::red',
    scoutName: 'Scout A',
    teamNumber: 3314,
    matchNumber: 1,
    eventKey: '2026MIKET',
    matchKey: 'qm1',
    allianceColor: 'red',
    timestamp: 1_000,
    comments: 'baseline',
    gameData: {
      auto: 1,
    },
    ...overrides,
  } satisfies ScoutingEntryBase<Record<string, unknown>>;
}

function pitEntry(comments: string, overrides: Record<string, unknown> = {}) {
  return {
    id: 'local-pit-3314',
    teamNumber: 3314,
    eventKey: '2026miket',
    scoutName: 'Contract Scout',
    timestamp: 100,
    gameData: {},
    comments,
    ...overrides,
  };
}

async function attachClient(
  clientId: string,
  artifact: DatasetJoinInvitation,
  adapter: ReturnType<typeof createInMemoryRemoteSyncAdapter>,
  eventKeys: string[] | undefined = ['2026miket'],
  joinDevice = true
): Promise<void> {
  activateClient(clientId);
  const connection = createRemoteSyncConnection(artifact, {
    deviceDisplayName: clientId,
    eventKeys,
  });
  saveRemoteSyncConnection(connection);
  if (joinDevice) {
    await adapter.joinDataset({
      datasetId: artifact.datasetId,
      credentialId: artifact.credentialId,
      credentialSecret: artifact.credentialSecret,
      deviceId: connection.deviceId,
      deviceDisplayName: clientId,
    });
  }
}

async function createContractDatasetFixture(
  adapter: ReturnType<typeof createInMemoryRemoteSyncAdapter>,
  input: {
    displayName: string;
    operatorDeviceId: string;
    projectId: string;
    joinedDeviceIds?: string[];
    scopeKey?: string;
  }
) {
  const dataset = await adapter.createDataset({
    displayName: input.displayName,
    operatorDeviceId: input.operatorDeviceId,
  });
  const credential = await adapter.createJoinCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId: input.operatorDeviceId,
  });
  const artifact: DatasetJoinInvitation = {
    datasetId: dataset.datasetId,
    datasetName: dataset.displayName,
    credentialId: credential.credentialId,
    credentialSecret: credential.secret,
    supportedBackend: createFirebaseBackendConnection({
      firebase: { projectId: input.projectId },
    }),
    ...(input.scopeKey ? { recommendedEventKeys: [input.scopeKey] } : {}),
  };
  for (const deviceId of input.joinedDeviceIds ?? []) {
    await adapter.joinDataset({
      datasetId: artifact.datasetId,
      credentialId: artifact.credentialId,
      credentialSecret: artifact.credentialSecret,
      deviceId,
      deviceDisplayName: deviceId,
    });
  }
  return { artifact, credential, dataset };
}

async function runContract(): Promise<void> {
  __resetRemoteSyncContractDb();
  scoutProfilePorts.clear();
  activeScoutProfilePort = undefined;

  assert.deepEqual(
    createCanonicalDocumentIdentity({
      documentType: 'match-scouting-entry',
      payload: scoutingEntry(),
    }),
    {
      documentType: 'match-scouting-entry',
      documentId: '2026miket::qm1::3314::red',
      scopeKey: '2026miket',
    },
    'match scouting identity preserves its transport-independent record id'
  );
  assert.deepEqual(
    createCanonicalDocumentIdentity({
      documentType: 'pit-scouting-entry',
      payload: {
        id: 'random-local-pit-id',
        teamNumber: 3314,
        eventKey: ' 2026MIKET ',
        scoutName: 'Scout A',
        timestamp: 1_000,
        gameData: {},
      },
    }),
    {
      documentType: 'pit-scouting-entry',
      documentId: '2026miket:3314',
      scopeKey: '2026miket',
    },
    'pit scouting identity converges on one team per event instead of a random local id'
  );
  assert.deepEqual(
    createCanonicalDocumentIdentity({
      documentType: 'scout-profile',
      scoutName: '  Scout   A  ',
    }),
    {
      documentType: 'scout-profile',
      documentId: 'scout a',
    },
    'Scout profile identity is season-wide and normalized without an Event scope key'
  );
  assert.deepEqual(
    inspectScoutNameCollision(['Scout A'], ' scout   a '),
    {
      status: 'collision',
      normalizedName: 'scout a',
      existingName: 'Scout A',
    },
    'an existing normalized Scout name requires an explicit collision decision'
  );

  const existingScoutProfile = {
    scout: {
      name: 'Scout A',
      stakes: 10,
      stakesFromPredictions: 8,
      totalPredictions: 2,
      correctPredictions: 1,
      currentStreak: 1,
      longestStreak: 2,
      detailedCommentsCount: 3,
      createdAt: 100,
      lastUpdated: 200,
    },
    predictions: [
      {
        id: 'local-qm1',
        scoutName: 'Scout A',
        eventKey: '2026MIKET',
        matchNumber: 1,
        predictedWinner: 'red',
        timestamp: 100,
        verified: false,
      },
    ],
    achievements: [
      {
        id: 'local-first',
        achievementId: 'first',
        scoutName: 'Scout A',
        unlockedAt: 150,
        progress: 100,
      },
    ],
  } satisfies ScoutProfileSyncPayload;
  const incomingScoutProfile = {
    scout: {
      name: ' scout   a ',
      stakes: 12,
      stakesFromPredictions: 9,
      totalPredictions: 3,
      correctPredictions: 2,
      currentStreak: 2,
      longestStreak: 3,
      detailedCommentsCount: 2,
      createdAt: 120,
      lastUpdated: 300,
    },
    predictions: [
      {
        id: 'remote-qm1',
        scoutName: ' scout   a ',
        eventKey: '2026miket',
        matchNumber: 1,
        predictedWinner: 'blue',
        timestamp: 200,
        verified: false,
      },
      {
        id: 'remote-qm2',
        scoutName: ' scout   a ',
        eventKey: '2026miket',
        matchNumber: 2,
        predictedWinner: 'red',
        timestamp: 250,
        verified: false,
      },
    ],
    achievements: [
      {
        id: 'remote-first',
        achievementId: 'first',
        scoutName: ' scout   a ',
        unlockedAt: 140,
        progress: 50,
      },
    ],
  } satisfies ScoutProfileSyncPayload;
  assert.deepEqual(
    reconcileScoutProfile(existingScoutProfile, incomingScoutProfile),
    {
      status: 'upsert',
      payload: {
        scout: {
          name: 'Scout A',
          stakes: 12,
          stakesFromPredictions: 9,
          totalPredictions: 3,
          correctPredictions: 2,
          currentStreak: 2,
          longestStreak: 3,
          detailedCommentsCount: 3,
          createdAt: 100,
          lastUpdated: 300,
        },
        predictions: [
          {
            id: 'remote-qm1',
            scoutName: 'Scout A',
            eventKey: '2026miket',
            matchNumber: 1,
            predictedWinner: 'blue',
            timestamp: 200,
            verified: false,
          },
          {
            id: 'remote-qm2',
            scoutName: 'Scout A',
            eventKey: '2026miket',
            matchNumber: 2,
            predictedWinner: 'red',
            timestamp: 250,
            verified: false,
          },
        ],
        achievements: [
          {
            id: 'remote-first',
            achievementId: 'first',
            scoutName: 'Scout A',
            unlockedAt: 140,
            progress: 100,
          },
        ],
      },
    },
    'Scout profile reconciliation durably merges aggregate state, predictions, and achievements'
  );
  assert.equal(
    reconcileScoutProfile(existingScoutProfile, {
      ...existingScoutProfile,
      predictions: existingScoutProfile.predictions.map(prediction => ({
        ...prediction,
        id: 'same-prediction-from-another-transport',
        eventKey: prediction.eventKey.toLowerCase(),
      })),
    }).status,
    'no-op',
    'mixed transports preserve one logical prediction despite transport-local row ids'
  );
  const profileCandidate = createScoutProfileSyncDocumentCandidate(incomingScoutProfile);
  assert.deepEqual(
    {
      documentId: profileCandidate.documentId,
      documentType: profileCandidate.documentType,
      scopeKey: profileCandidate.scopeKey,
      tombstone: profileCandidate.tombstone,
    },
    {
      documentId: 'scout a',
      documentType: 'scout-profile',
      scopeKey: undefined,
      tombstone: false,
    },
    'Scout profile canonical documents are season-wide and keyed by normalized Scout name'
  );
  const canonicalProfileReconciliation = reconcileCanonicalDocumentCandidate(
    {
      ...createScoutProfileSyncDocumentCandidate(existingScoutProfile),
      datasetId: 'identity-contract-dataset',
      revision: 1,
      updatedAt: 200,
      updatedByDeviceId: 'client-a',
    },
    profileCandidate
  );
  assert.deepEqual(
    canonicalProfileReconciliation.status === 'commit'
      ? {
          status: canonicalProfileReconciliation.status,
          documentId: canonicalProfileReconciliation.documentCandidate.documentId,
          scopeKey: canonicalProfileReconciliation.documentCandidate.scopeKey,
          detailedCommentsCount:
            canonicalProfileReconciliation.documentCandidate.payload.scout.detailedCommentsCount,
          predictionIds: canonicalProfileReconciliation.documentCandidate.payload.predictions.map(
            prediction => prediction.id
          ),
          achievementIds: canonicalProfileReconciliation.documentCandidate.payload.achievements.map(
            achievement => achievement.achievementId
          ),
        }
      : canonicalProfileReconciliation,
    {
      status: 'commit',
      documentId: 'scout a',
      scopeKey: undefined,
      detailedCommentsCount: 3,
      predictionIds: ['remote-qm1', 'remote-qm2'],
      achievementIds: ['first'],
    },
    'the authoritative reconciliation boundary commits a merged Scout profile candidate'
  );

  const profileAdapter = createInMemoryRemoteSyncAdapter();
  const { dataset: profileDataset } = await createContractDatasetFixture(profileAdapter, {
    displayName: 'Scout profile reconciliation dataset',
    operatorDeviceId: 'profile-operator',
    projectId: 'profile-reconciliation-contract',
    joinedDeviceIds: ['profile-client-a', 'profile-client-b'],
  });
  await profileAdapter.pushDocuments({
    datasetId: profileDataset.datasetId,
    deviceId: 'profile-client-a',
    documents: [createScoutProfileSyncDocumentCandidate(existingScoutProfile)],
  });
  const mergedProfilePush = await profileAdapter.pushDocuments({
    datasetId: profileDataset.datasetId,
    deviceId: 'profile-client-b',
    documents: [profileCandidate],
  });
  assert.deepEqual(
    {
      revision: mergedProfilePush.committed[0]?.revision,
      detailedCommentsCount: mergedProfilePush.committed[0]?.payload.scout.detailedCommentsCount,
      predictionIds: mergedProfilePush.committed[0]?.payload.predictions.map(
        prediction => prediction.id
      ),
    },
    {
      revision: 2,
      detailedCommentsCount: 3,
      predictionIds: ['remote-qm1', 'remote-qm2'],
    },
    'the adapter stores the merged Scout profile rather than blindly replacing it'
  );

  const atomicPushAdapter = createInMemoryRemoteSyncAdapter();
  const { dataset: atomicPushDataset } = await createContractDatasetFixture(atomicPushAdapter, {
    displayName: 'Atomic Canonical document push dataset',
    operatorDeviceId: 'atomic-push-operator',
    projectId: 'atomic-push-contract',
    joinedDeviceIds: ['atomic-push-writer', 'atomic-push-reader'],
  });
  const atomicPushSeed = await atomicPushAdapter.pushDocuments({
    datasetId: atomicPushDataset.datasetId,
    deviceId: 'atomic-push-writer',
    documents: [createScoutProfileSyncDocumentCandidate(existingScoutProfile)],
  });
  const conflictingAtomicProfile = createScoutProfileSyncDocumentCandidate({
    ...existingScoutProfile,
    predictions: existingScoutProfile.predictions.map(prediction => ({
      ...prediction,
      predictedWinner: 'blue',
    })),
  });
  await assert.rejects(
    () =>
      atomicPushAdapter.pushDocuments({
        datasetId: atomicPushDataset.datasetId,
        deviceId: 'atomic-push-writer',
        documents: [
          {
            documentId: '2026miket::qm99::3314::red',
            documentType: 'match-scouting-entry',
            scopeKey: '2026miket',
            tombstone: false,
            payload: scoutingEntry({
              id: '2026miket::qm99::3314::red',
              matchKey: 'qm99',
              matchNumber: 99,
            }),
          },
          conflictingAtomicProfile,
        ],
      }),
    /same identity and timestamp disagree/
  );
  const atomicPushCatchUp = await atomicPushAdapter.pullChanges({
    datasetId: atomicPushDataset.datasetId,
    deviceId: 'atomic-push-reader',
    afterCursor: atomicPushSeed.cursor,
  });
  assert.deepEqual(
    atomicPushCatchUp,
    {
      changes: [],
      nextCursor: atomicPushSeed.cursor,
      hasMore: false,
    },
    'a rejected multi-document push commits no Canonical sync documents or Sync cursor changes'
  );

  const wholeDocumentAdapter = createInMemoryRemoteSyncAdapter();
  const { artifact: wholeDocumentArtifact, dataset: wholeDocumentDataset } =
    await createContractDatasetFixture(wholeDocumentAdapter, {
      displayName: 'Whole-document upsert dataset',
      operatorDeviceId: 'whole-document-operator',
      projectId: 'whole-document-upsert-contract',
      joinedDeviceIds: ['whole-document-writer', 'whole-document-reader'],
    });
  const firstWholeDocumentPush = await wholeDocumentAdapter.pushDocuments({
    datasetId: wholeDocumentDataset.datasetId,
    deviceId: 'whole-document-writer',
    documents: [
      {
        documentId: '2026miket:3314',
        documentType: 'pit-scouting-entry',
        scopeKey: '2026miket',
        tombstone: false,
        payload: pitEntry('first version', { transientField: 'remove me' }),
      },
    ],
  });
  await wholeDocumentAdapter.pushDocuments({
    datasetId: wholeDocumentDataset.datasetId,
    deviceId: 'whole-document-writer',
    documents: [
      {
        documentId: '2026miket:3314',
        documentType: 'pit-scouting-entry',
        scopeKey: '2026miket',
        tombstone: false,
        payload: pitEntry('replacement version'),
      },
    ],
  });
  const wholeDocumentCatchUp = await wholeDocumentAdapter.pullChanges({
    datasetId: wholeDocumentDataset.datasetId,
    deviceId: 'whole-document-reader',
    afterCursor: firstWholeDocumentPush.cursor,
  });
  assert.deepEqual(
    {
      revision: wholeDocumentCatchUp.changes[0]?.document.revision,
      payload: wholeDocumentCatchUp.changes[0]?.document.payload,
    },
    {
      revision: 2,
      payload: pitEntry('replacement version'),
    },
    'the Sync service replays a full-document replacement rather than a field patch'
  );

  await attachClient('queue-replay-client', wholeDocumentArtifact, wholeDocumentAdapter);
  const replayedEntry = scoutingEntry({
    id: '2026miket::qm22::3314::blue',
    matchKey: 'qm22',
    matchNumber: 22,
    allianceColor: 'blue',
    timestamp: 22_000,
    comments: 'survives transient service failure',
  });
  await saveScoutingEntry(replayedEntry);
  let rejectNextPush = true;
  const transientFailureAdapter = new Proxy(wholeDocumentAdapter, {
    get(target, property, receiver) {
      if (property !== 'pushDocuments') {
        return Reflect.get(target, property, receiver);
      }
      return async (input: Parameters<ScoutRemoteSyncClient['pushDocuments']>[0]) => {
        if (rejectNextPush) {
          rejectNextPush = false;
          throw new Error('temporary Sync service failure');
        }
        return target.pushDocuments(input);
      };
    },
  }) satisfies ScoutRemoteSyncClient;
  await assert.rejects(
    () => syncScoutingEntries(transientFailureAdapter),
    /temporary Sync service failure/,
    'a transient Sync service failure is observable to the client'
  );
  assert.deepEqual(
    {
      queueState: canonicalDocumentQueue.getHealth().state,
      pendingWrites: canonicalDocumentQueue.getHealth().pendingWrites,
    },
    {
      queueState: 'error',
      pendingWrites: 1,
    },
    'a failed push leaves one client-visible pending write ready for replay'
  );
  const replaySync = await syncScoutingEntries(transientFailureAdapter);
  assert.equal(replaySync.pushedCount, 1, 'the next sync replays the retained queue item');
  assert.deepEqual(
    {
      queueState: canonicalDocumentQueue.getHealth().state,
      pendingWrites: canonicalDocumentQueue.getHealth().pendingWrites,
    },
    { queueState: 'idle', pendingWrites: 0 },
    'successful queue replay restores idle client-visible Queue health'
  );

  await attachClient('queue-replay-observer', wholeDocumentArtifact, wholeDocumentAdapter);
  await syncScoutingEntries(wholeDocumentAdapter);
  assert.deepEqual(
    __getRemoteSyncContractEntry(replayedEntry.id),
    { ...replayedEntry, eventKey: '2026miket' },
    'another client catches up the full document committed by queue replay'
  );

  activateClient('offline-only');
  await saveScoutingEntry(scoutingEntry());
  assert.equal(
    canonicalDocumentQueue.list({ documentType: 'match-scouting-entry' }).length,
    0,
    'offline local writes do not create a remote queue'
  );

  const adapter = createInMemoryRemoteSyncAdapter();
  const { artifact, credential, dataset } = await createContractDatasetFixture(adapter, {
    displayName: 'Remote sync contract dataset',
    operatorDeviceId: 'operator',
    projectId: 'remote-sync-contract',
    scopeKey: '2026miket',
  });

  activateClient('join-prune-client');
  await saveScoutingEntry(
    scoutingEntry({
      id: '2026oncmp::qm9::3314::red',
      eventKey: '2026oncmp',
      matchKey: 'qm9',
      matchNumber: 9,
    })
  );
  const joinPruneConnection = createRemoteSyncConnection(artifact, {
    deviceDisplayName: 'join-prune-client',
    eventKeys: ['2026miket'],
  });
  const joinPrunePreview = await updateEventSyncScope(['2026miket'], {
    connection: joinPruneConnection,
  });
  assert.equal(
    joinPrunePreview.status,
    'confirmation-required',
    'joining with a narrow scope protects pre-join local records as unsynced writes'
  );
  assert.equal(
    loadRemoteSyncConnection(),
    null,
    'join remains pending until local pruning is confirmed'
  );
  assert.ok(
    __getRemoteSyncContractEntry('2026oncmp::qm9::3314::red'),
    'pending join preserves the pre-join local record'
  );
  const confirmedJoinPrune = await updateEventSyncScope(['2026miket'], {
    connection: joinPruneConnection,
    confirmation: joinPrunePreview.confirmation,
  });
  assert.equal(
    confirmedJoinPrune.status,
    'applied',
    'confirmed join applies the device-local scope'
  );
  assert.equal(
    __getRemoteSyncContractEntry('2026oncmp::qm9::3314::red'),
    undefined,
    'confirmed join prunes the out-of-scope pre-join record locally'
  );

  await attachClient('client-a', artifact, adapter);
  const clientAQueueConnection = loadRemoteSyncConnection();
  assert.ok(clientAQueueConnection);
  const foreignMatchQueueItem = canonicalDocumentQueue.enqueue({
    datasetId: clientAQueueConnection.datasetId,
    deviceId: 'foreign-device',
    documentId: '2026miket::qm99::3314::red',
    documentType: 'match-scouting-entry',
    operation: 'upsert',
    document: {
      documentId: '2026miket::qm99::3314::red',
      documentType: 'match-scouting-entry',
      scopeKey: '2026miket',
      tombstone: false,
      payload: scoutingEntry({
        id: '2026miket::qm99::3314::red',
        matchKey: 'qm99',
        matchNumber: 99,
      }),
    },
  });
  const foreignProfileQueueItem = canonicalDocumentQueue.enqueue({
    datasetId: clientAQueueConnection.datasetId,
    deviceId: 'foreign-device',
    documentId: 'foreign scout',
    documentType: 'scout-profile',
    operation: 'upsert',
    scoutName: 'Foreign Scout',
  });
  await saveScoutingEntry(scoutingEntry());
  assert.equal(
    canonicalDocumentQueue.list({
      datasetId: clientAQueueConnection.datasetId,
      deviceId: clientAQueueConnection.deviceId,
      documentType: 'match-scouting-entry',
    }).length,
    1,
    'local scouting entry is queued'
  );
  assert.equal(canonicalDocumentQueue.getHealth().state, 'offline', 'pending queue is actionable');

  const firstSync = await syncScoutingEntries(adapter);
  assert.equal(firstSync.pushedCount, 1, 'queued entry is pushed');
  assert.equal(firstSync.cursor, 1, 'push advances the sync cursor');
  assert.equal(
    canonicalDocumentQueue.list({
      datasetId: clientAQueueConnection.datasetId,
      deviceId: clientAQueueConnection.deviceId,
      documentType: 'match-scouting-entry',
    }).length,
    0,
    'successful push drains the queue'
  );
  assert.deepEqual(
    canonicalDocumentQueue
      .list({ datasetId: clientAQueueConnection.datasetId, deviceId: 'foreign-device' })
      .map(item => item.id)
      .sort(),
    [foreignMatchQueueItem.id, foreignProfileQueueItem.id].sort(),
    "syncing one device does not push or acknowledge another device's queued documents"
  );
  canonicalDocumentQueue.acknowledge([foreignMatchQueueItem.id, foreignProfileQueueItem.id]);
  const joinedDeviceId = loadRemoteSyncConnection()?.deviceId;
  assert.ok(joinedDeviceId, 'sync preserves the joined device identity');

  const portableSnapshot = await adapter.createPortableDatasetSnapshotServerLocal({
    datasetId: dataset.datasetId,
    actorDeviceId: 'utilities-server-local',
    actorDisplayName: 'Utilities server-local operator',
    snapshotLabel: 'Before qualification 12',
  });
  assert.deepEqual(
    {
      protocolVersion: portableSnapshot.protocolVersion,
      dataset: portableSnapshot.dataset,
      cursor: portableSnapshot.cursor,
      documentIds: portableSnapshot.documents.map(document => document.documentId),
      snapshotLabel: portableSnapshot.snapshotLabel,
      actorDeviceId: portableSnapshot.createdBy.actorDeviceId,
    },
    {
      protocolVersion: 1,
      dataset,
      cursor: 1,
      documentIds: ['2026miket::qm1::3314::red'],
      snapshotLabel: 'Before qualification 12',
      actorDeviceId: 'utilities-server-local',
    },
    'the privileged admin seam produces a portable current-state dataset snapshot'
  );
  assert.deepEqual(
    await adapter.getPortableDatasetSnapshotServerLocal(
      dataset.datasetId,
      portableSnapshot.snapshotId
    ),
    portableSnapshot,
    'portable snapshots are durably retrievable for later restore or migration'
  );
  const unconfirmedRestore = await adapter.restorePortableDatasetSnapshotServerLocal({
    datasetId: dataset.datasetId,
    snapshot: portableSnapshot,
    actorDeviceId: 'utilities-server-local',
    actorDisplayName: 'Utilities server-local operator',
    warningAccepted: false,
    typedDatasetName: dataset.displayName,
  });
  assert.deepEqual(
    unconfirmedRestore,
    {
      status: 'confirmation-required',
      requiredDatasetName: dataset.displayName,
    },
    'server-local destructive restore requires both the warning and typed dataset name'
  );

  const joinedOverview = await adapter.getJoinedDatasetOverview({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
  });
  assert.deepEqual(
    {
      datasetId: joinedOverview.datasetId,
      documentCount: joinedOverview.summary.documentCount,
      joinedDeviceCount: joinedOverview.summary.joinedDeviceCount,
      currentCursor: joinedOverview.summary.currentCursor,
      hasCreatedAt: joinedOverview.summary.createdAt > 0,
      hasLastChangedAt: (joinedOverview.summary.lastChangedAt ?? 0) > 0,
      cleanupCapableDevices: joinedOverview.cleanupCapableDevices,
      recentRestoreEvents: joinedOverview.recentRestoreEvents,
    },
    {
      datasetId: dataset.datasetId,
      documentCount: 1,
      joinedDeviceCount: 1,
      currentCursor: 1,
      hasCreatedAt: true,
      hasLastChangedAt: true,
      cleanupCapableDevices: [],
      recentRestoreEvents: [],
    },
    'an ordinary joined device can read broad dataset health without privileged state'
  );
  await assert.rejects(
    () =>
      adapter.getJoinedDatasetOverview({
        datasetId: dataset.datasetId,
        deviceId: 'not-joined',
      }),
    /not joined/,
    'dataset health remains limited to joined devices'
  );

  const unprovisionedCleanupCredential = await adapter.createCleanupCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId: joinedDeviceId,
  });
  const expiredCleanupCredential = await adapter.createCleanupCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId: 'operator',
    expiresAt: 1,
  });
  await assert.rejects(
    () =>
      adapter.provisionCleanupAuthority({
        datasetId: dataset.datasetId,
        deviceId: joinedDeviceId,
        credentialId: credential.credentialId,
        credentialSecret: credential.secret,
      }),
    /Cleanup credential not found/,
    'an ordinary Dataset join credential cannot grant cleanup authority'
  );
  await assert.rejects(
    () =>
      adapter.provisionCleanupAuthority({
        datasetId: dataset.datasetId,
        deviceId: joinedDeviceId,
        credentialId: unprovisionedCleanupCredential.credentialId,
        credentialSecret: 'incorrect-secret',
      }),
    /secret does not match/,
    'cleanup authority requires the Cleanup credential secret'
  );
  await assert.rejects(
    () =>
      adapter.provisionCleanupAuthority({
        datasetId: dataset.datasetId,
        deviceId: joinedDeviceId,
        credentialId: expiredCleanupCredential.credentialId,
        credentialSecret: expiredCleanupCredential.secret,
      }),
    /expired/,
    'expired Cleanup credentials cannot grant cleanup authority'
  );
  await assert.rejects(
    () =>
      adapter.provisionCleanupAuthority({
        datasetId: dataset.datasetId,
        deviceId: 'not-joined',
        credentialId: unprovisionedCleanupCredential.credentialId,
        credentialSecret: unprovisionedCleanupCredential.secret,
      }),
    /not joined/,
    'cleanup authority can only be provisioned to a joined device'
  );
  const overviewWithoutCleanupAuthority = await adapter.getJoinedDatasetOverview({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
  });
  assert.deepEqual(
    overviewWithoutCleanupAuthority.cleanupCapableDevices,
    [],
    'credential creators and expired provisions are not shown as current cleanup authority'
  );
  await adapter.provisionCleanupAuthority({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
    credentialId: unprovisionedCleanupCredential.credentialId,
    credentialSecret: unprovisionedCleanupCredential.secret,
  });
  const overviewWithCleanupAuthority = await adapter.getJoinedDatasetOverview({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
  });
  assert.deepEqual(
    overviewWithCleanupAuthority.cleanupCapableDevices,
    [
      {
        deviceId: joinedDeviceId,
        displayName: 'client-a',
      },
    ],
    'joined devices can see which device currently holds cleanup authority'
  );

  await adapter.recordDatasetEvent({
    datasetId: dataset.datasetId,
    eventId: 'backup-before-restore',
    eventType: 'backup',
    actorDeviceId: joinedDeviceId,
    actorDisplayName: 'client-a',
    occurredAt: 2_000,
    snapshotId: 'snapshot-backup',
    snapshotLabel: 'Routine 11:55 backup',
  });
  await adapter.recordDatasetEvent({
    datasetId: dataset.datasetId,
    eventId: 'restore-after-bad-import',
    eventType: 'restore',
    actorDeviceId: joinedDeviceId,
    actorDisplayName: 'client-a',
    occurredAt: 3_000,
    snapshotId: 'snapshot-good-state',
    snapshotLabel: 'Before qualification 12',
    reason: 'Undo accidental duplicate import',
  });
  const overviewWithRestore = await adapter.getJoinedDatasetOverview({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
  });
  assert.deepEqual(
    overviewWithRestore.recentRestoreEvents,
    [
      {
        eventId: 'restore-after-bad-import',
        actorDeviceId: joinedDeviceId,
        actorDisplayName: 'client-a',
        occurredAt: 3_000,
        snapshotId: 'snapshot-good-state',
        snapshotLabel: 'Before qualification 12',
        reason: 'Undo accidental duplicate import',
      },
    ],
    'shared history includes attributed restore context but excludes routine backup noise'
  );
  const overviewMarkup = renderToStaticMarkup(
    createElement(JoinedDatasetOverviewPanel, { overview: overviewWithRestore })
  );
  for (const visibleText of [
    'Team space status',
    '1 shared record',
    '1 joined device',
    'client-a',
    'Can delete records',
    'Before qualification 12',
    'snapshot-good-state',
    'Undo accidental duplicate import',
  ]) {
    assert.match(overviewMarkup, new RegExp(visibleText), 'joined overview shows ' + visibleText);
  }
  assert.doesNotMatch(
    overviewMarkup,
    /Routine 11:55 backup|snapshot-backup|cleanup credential|Create backup|Restore dataset/i,
    'joined overview does not render backup noise, credentials, or recovery controls'
  );

  await attachClient('client-b', artifact, adapter);
  const secondSync = await syncScoutingEntries(adapter);
  assert.equal(secondSync.pulledCount, 1, 'second client catches up from cursor zero');
  assert.equal(
    __getRemoteSyncContractEntry('2026miket::qm1::3314::red')?.timestamp,
    1_000,
    'second client applied the canonical scouting entry'
  );
  assert.equal(
    canonicalDocumentQueue.list({ documentType: 'match-scouting-entry' }).length,
    0,
    'remote pulls do not requeue entries'
  );

  activateClient('client-a');
  await saveScoutingEntry(
    scoutingEntry({
      timestamp: 900,
      comments: 'stale local overwrite',
    })
  );
  assert.equal(
    canonicalDocumentQueue.list({ documentType: 'match-scouting-entry' }).length,
    1,
    'stale local write still enters the queue'
  );

  const staleSync = await syncScoutingEntries(adapter);
  assert.equal(staleSync.cursor, 2, 'stale write produces an authoritative cursor echo');
  assert.equal(
    __getRemoteSyncContractEntry('2026miket::qm1::3314::red')?.timestamp,
    1_000,
    'stale client converges back to the authoritative scouting entry'
  );

  activateClient('client-b');
  const catchUpAfterStale = await syncScoutingEntries(adapter);
  assert.equal(catchUpAfterStale.cursor, 2, 'second client can replay the conflict cursor');
  assert.equal(
    __getRemoteSyncContractEntry('2026miket::qm1::3314::red')?.timestamp,
    1_000,
    'authoritative conflict replay does not regress another client'
  );

  activateClient('scoped-client');
  await attachClient('scoped-client', artifact, adapter, ['2026miket', '2026oncmp']);
  await saveScoutingEntry(scoutingEntry());
  await saveScoutingEntry(
    scoutingEntry({
      id: '2026oncmp::qm2::3314::blue',
      eventKey: '2026ONCMP',
      matchKey: 'qm2',
      matchNumber: 2,
      allianceColor: 'blue',
      timestamp: 2_000,
    })
  );
  assert.equal(
    canonicalDocumentQueue.list({ documentType: 'match-scouting-entry' }).length,
    2,
    'selected Event sync scope queues each selected event'
  );
  const scopedQueueConnection = loadRemoteSyncConnection();
  assert.ok(scopedQueueConnection);
  const foreignScopedQueueItem = canonicalDocumentQueue.enqueue({
    datasetId: scopedQueueConnection.datasetId,
    deviceId: 'foreign-scope-device',
    documentId: '2026oncmp::qm98::3314::red',
    documentType: 'match-scouting-entry',
    operation: 'upsert',
    document: {
      documentId: '2026oncmp::qm98::3314::red',
      documentType: 'match-scouting-entry',
      scopeKey: '2026oncmp',
      tombstone: false,
      payload: scoutingEntry({
        id: '2026oncmp::qm98::3314::red',
        eventKey: '2026oncmp',
        matchKey: 'qm98',
        matchNumber: 98,
      }),
    },
  });

  const blockedScopeChange = await updateEventSyncScope(['2026miket']);
  assert.equal(
    blockedScopeChange.status,
    'confirmation-required',
    'scope reduction with unsynced writes requires confirmation'
  );
  assert.equal(
    blockedScopeChange.unsyncedWriteCount,
    1,
    'destructive scope change reports discarded writes'
  );
  assert.deepEqual(
    getEventSyncScope().eventKeys,
    ['2026miket', '2026oncmp'],
    'blocked scope change preserves device configuration'
  );
  assert.ok(
    __getRemoteSyncContractEntry('2026oncmp::qm2::3314::blue'),
    'blocked scope change preserves local scouting records'
  );

  const editedEntry = __getRemoteSyncContractEntry('2026oncmp::qm2::3314::blue');
  assert.ok(editedEntry);
  await saveScoutingEntry({ ...editedEntry, timestamp: 2_001 });
  const refreshedScopeChange = await updateEventSyncScope(['2026miket'], {
    confirmation: blockedScopeChange.confirmation,
  });
  assert.equal(
    refreshedScopeChange.status,
    'confirmation-required',
    'a replacement write requires a fresh review even when the count stays the same'
  );
  assert.equal(__getRemoteSyncContractEntry(editedEntry.id)?.timestamp, 2_001);
  assert.equal(refreshedScopeChange.reviewChanged, true);
  const appliedScopeChange = await updateEventSyncScope(['2026miket'], {
    confirmation: refreshedScopeChange.confirmation,
  });
  assert.equal(
    appliedScopeChange.status,
    'applied',
    'confirmed destructive scope change is applied'
  );
  assert.equal(
    appliedScopeChange.prunedRecordCount,
    1,
    'out-of-scope scouting records are pruned locally'
  );
  assert.equal(
    appliedScopeChange.discardedQueueCount,
    1,
    'out-of-scope queued writes are discarded'
  );
  assert.equal(
    __getRemoteSyncContractEntry('2026oncmp::qm2::3314::blue'),
    undefined,
    'Scope pruning removes only the out-of-scope local record'
  );
  assert.deepEqual(
    canonicalDocumentQueue
      .list({ datasetId: scopedQueueConnection.datasetId, deviceId: 'foreign-scope-device' })
      .map(item => item.id),
    [foreignScopedQueueItem.id],
    "one device's Event sync scope does not discard another device's queued writes"
  );
  canonicalDocumentQueue.acknowledge([foreignScopedQueueItem.id]);
  assert.equal(
    canonicalDocumentQueue.list({ documentType: 'match-scouting-entry' }).length,
    1,
    'in-scope queued writes survive Scope pruning'
  );

  await attachClient('tombstone-scope-client', artifact, adapter, ['2026miket', '2026oncmp']);
  await saveScoutingEntry(
    scoutingEntry({
      id: '2026oncmp::qm8::3314::red',
      eventKey: '2026oncmp',
      matchKey: 'qm8',
      matchNumber: 8,
      timestamp: 8_000,
    })
  );
  await syncScoutingEntries(adapter);
  await deleteScoutingEntry('2026oncmp::qm8::3314::red');
  assert.equal(
    canonicalDocumentQueue.list({ documentType: 'match-scouting-entry' }).length,
    0,
    'an ordinary local deletion cannot queue a destructive shared tombstone'
  );
  const tombstoneScopeChange = await updateEventSyncScope(['2026miket']);
  assert.equal(
    tombstoneScopeChange.status,
    'applied',
    'scope reduction applies immediately when no ordinary shared deletion is queued'
  );

  await attachClient('all-events-publisher', artifact, adapter, []);
  await saveScoutingEntry(
    scoutingEntry({
      id: '2026oncmp::qm3::3314::red',
      eventKey: '2026ONCMP',
      matchKey: 'qm3',
      matchNumber: 3,
      timestamp: 3_000,
    })
  );
  await syncScoutingEntries(adapter);

  await updateEventSyncScope(['2026miket']);
  assert.equal(__getRemoteSyncContractEntry('2026oncmp::qm3::3314::red'), undefined);
  await updateEventSyncScope([]);
  await syncScoutingEntries(adapter);
  assert.equal(
    __getRemoteSyncContractEntry('2026oncmp::qm3::3314::red')?.timestamp,
    3_000,
    'widening restores records originally published by this device'
  );

  await attachClient('scope-widening-client', artifact, adapter, ['2026miket']);
  await syncScoutingEntries(adapter);
  assert.equal(
    __getRemoteSyncContractEntry('2026oncmp::qm3::3314::red'),
    undefined,
    'narrow scope does not retain another event'
  );

  const widerExportRead = await readScopedOnlineScoutingEntries(adapter, [
    '2026miket',
    '2026oncmp',
  ]);
  assert.equal(
    widerExportRead.entries.some(entry => entry.id === '2026oncmp::qm3::3314::red'),
    true,
    'Scoped online export can read a wider remote event subset'
  );
  assert.equal(
    __getRemoteSyncContractEntry('2026oncmp::qm3::3314::red'),
    undefined,
    'wider export reads do not retain the remote record locally'
  );
  assert.deepEqual(
    getEventSyncScope().eventKeys,
    ['2026miket'],
    'wider export reads do not widen Event sync scope'
  );

  await updateEventSyncScope(['2026miket', '2026oncmp']);
  await syncScoutingEntries(adapter);
  assert.equal(
    __getRemoteSyncContractEntry('2026oncmp::qm3::3314::red')?.timestamp,
    3_000,
    'widening Event sync scope replays previously skipped cursor history'
  );

  await updateEventSyncScope(['2026miket']);
  assert.deepEqual(
    getScopedOnlineExportDefault().eventKeys,
    ['2026miket'],
    'Scoped online export defaults from the current Event sync scope'
  );
  const exportSelection = createScopedOnlineExportSelection(['2026miket', '2026oncmp']);
  assert.deepEqual(
    exportSelection.eventKeys,
    ['2026miket', '2026oncmp'],
    'Scoped online export may read beyond the current replication scope'
  );
  assert.deepEqual(
    getEventSyncScope().eventKeys,
    ['2026miket'],
    'wider export reads do not widen local retention'
  );
  assert.deepEqual(
    loadRemoteSyncConnection()?.eventSyncScope.eventKeys,
    ['2026miket'],
    'export selection leaves the stored device configuration unchanged'
  );

  await attachClient('profile-sync-client-a', artifact, adapter, ['2026miket']);
  await requireActiveScoutProfilePort().saveLocalProfile(existingScoutProfile);
  assert.equal(
    canonicalDocumentQueue.getHealth().pendingWrites,
    1,
    'a local Scout profile change enters the durable Remote sync queue'
  );
  await syncScoutingEntries(adapter);

  await attachClient('profile-sync-client-b', artifact, adapter, ['2026oncmp']);
  await syncScoutingEntries(adapter);
  assert.deepEqual(
    await requireActiveScoutProfilePort().loadProfile('scout a'),
    createScoutProfileSyncDocumentCandidate(existingScoutProfile).payload,
    'Scout profiles pull onto another joined device regardless of Event sync scope'
  );
  assert.equal(
    canonicalDocumentQueue.getHealth().pendingWrites,
    0,
    'applying a remote Scout profile through the port does not requeue it as a local change'
  );

  const deliverableProfile = {
    ...existingScoutProfile,
    scout: { ...existingScoutProfile.scout, name: 'Deliverable Scout' },
    predictions: existingScoutProfile.predictions.map(prediction => ({
      ...prediction,
      id: 'deliverable-' + prediction.id,
      scoutName: 'Deliverable Scout',
    })),
    achievements: existingScoutProfile.achievements.map(achievement => ({
      ...achievement,
      id: 'deliverable-' + achievement.id,
      scoutName: 'Deliverable Scout',
    })),
  } satisfies ScoutProfileSyncPayload;
  await requireActiveScoutProfilePort().saveLocalProfile(deliverableProfile);
  const profileQueueConnection = loadRemoteSyncConnection();
  assert.ok(profileQueueConnection);
  canonicalDocumentQueue.enqueue({
    datasetId: profileQueueConnection.datasetId,
    deviceId: profileQueueConnection.deviceId,
    documentId: 'missing-local-profile',
    documentType: 'scout-profile',
    operation: 'upsert',
    scoutName: 'Missing Local Profile',
  });
  await syncScoutingEntries(adapter);
  assert.equal(
    canonicalDocumentQueue.list({ documentType: 'scout-profile' }).length,
    0,
    'a missing local Scout profile is acknowledged while deliverable profiles still sync'
  );

  // A season of scouts must not share one transaction, which Firestore would reject.
  for (let index = 0; index < MATCH_UPLOAD_BATCH_SIZE * 2 + 1; index += 1) {
    const name = 'Season Scout ' + index;
    await requireActiveScoutProfilePort().saveLocalProfile({
      scout: { ...incomingScoutProfile.scout, name },
      predictions: [],
      achievements: [],
    });
  }
  const profileBatches: number[] = [];
  await syncScoutingEntries(
    new Proxy(adapter, {
      get(target, property) {
        if (property === 'pushDocuments') {
          return (input: Parameters<typeof adapter.pushDocuments>[0]) => {
            profileBatches.push(input.documents.length);
            return target.pushDocuments(input);
          };
        }
        const value = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    })
  );
  assert.deepEqual(profileBatches, [MATCH_UPLOAD_BATCH_SIZE, MATCH_UPLOAD_BATCH_SIZE, 1]);
  assert.equal(canonicalDocumentQueue.list({ documentType: 'scout-profile' }).length, 0);

  await requireActiveScoutProfilePort().saveLocalProfile(incomingScoutProfile);
  await syncScoutingEntries(adapter);

  const publishedProfile = await requireActiveScoutProfilePort().loadProfile('Scout A');
  await updateEventSyncScope([]);
  await syncScoutingEntries(adapter);
  assert.deepEqual(
    await requireActiveScoutProfilePort().loadProfile('Scout A'),
    publishedProfile,
    'cursor replay preserves the latest profile revision published by this device'
  );

  activateClient('profile-sync-client-a');
  await syncScoutingEntries(adapter);
  const convergedScoutProfile = await requireActiveScoutProfilePort().loadProfile('Scout A');
  assert.deepEqual(
    {
      detailedCommentsCount: convergedScoutProfile?.scout.detailedCommentsCount,
      predictionIds: convergedScoutProfile?.predictions.map(prediction => prediction.id),
    },
    {
      detailedCommentsCount: 3,
      predictionIds: ['remote-qm1', 'remote-qm2'],
    },
    'joined devices converge the merged durable Scout profile instead of replacing it'
  );

  const remoteCollisionProfile = {
    ...existingScoutProfile,
    scout: {
      ...existingScoutProfile.scout,
      name: 'Casey',
    },
    predictions: existingScoutProfile.predictions.map(prediction => ({
      ...prediction,
      id: 'casey-remote-qm1',
      scoutName: 'Casey',
    })),
    achievements: existingScoutProfile.achievements.map(achievement => ({
      ...achievement,
      id: 'casey-remote-first',
      scoutName: 'Casey',
    })),
  } satisfies ScoutProfileSyncPayload;
  await requireActiveScoutProfilePort().saveLocalProfile(remoteCollisionProfile);
  await syncScoutingEntries(adapter);

  await attachClient('profile-collision-client', artifact, adapter, ['2026miket']);
  const localCollisionProfile = {
    ...incomingScoutProfile,
    scout: {
      ...incomingScoutProfile.scout,
      name: ' casey ',
      detailedCommentsCount: 7,
    },
    predictions: incomingScoutProfile.predictions.map(prediction => ({
      ...prediction,
      id: 'casey-local-' + prediction.matchNumber,
      scoutName: ' casey ',
    })),
    achievements: incomingScoutProfile.achievements.map(achievement => ({
      ...achievement,
      id: 'casey-local-first',
      scoutName: ' casey ',
    })),
  } satisfies ScoutProfileSyncPayload;
  await requireActiveScoutProfilePort().saveLocalProfile(localCollisionProfile);
  await assert.rejects(
    () => syncScoutingEntries(adapter),
    error => error instanceof Error && error.name === 'ScoutNameCollisionError',
    'an unbound local Scout profile cannot silently merge into an existing normalized name'
  );
  assert.deepEqual(
    loadPendingScoutNameCollisions(dataset.datasetId).map(collision => ({
      documentId: collision.documentId,
      localName: collision.localName,
      remoteName: collision.remoteName,
    })),
    [
      {
        documentId: 'casey',
        localName: 'casey',
        remoteName: 'Casey',
      },
    ],
    'Scout-name collision details remain available for an explicit user choice'
  );
  await resolveScoutNameCollision({
    datasetId: dataset.datasetId,
    documentId: 'casey',
    decision: 'join-existing',
  });
  await syncScoutingEntries(adapter);
  const joinedExistingScoutProfile = await requireActiveScoutProfilePort().loadProfile('Casey');
  assert.equal(
    joinedExistingScoutProfile?.scout.detailedCommentsCount,
    7,
    'confirming join-existing allows durable profile reconciliation to continue'
  );

  await attachClient('local-export-client', artifact, adapter, ['2026miket']);
  await saveScoutingEntry(
    scoutingEntry({
      id: '2026miket::qm21::3314::red',
      matchKey: 'qm21',
      matchNumber: 21,
      timestamp: 21_000,
    })
  );
  const localExportConnection = loadRemoteSyncConnection();
  assert.ok(localExportConnection);
  const foreignExportQueueItem = canonicalDocumentQueue.enqueue({
    datasetId: localExportConnection.datasetId,
    deviceId: 'foreign-export-device',
    documentId: '2026miket::qm97::3314::red',
    documentType: 'match-scouting-entry',
    operation: 'upsert',
    document: {
      documentId: '2026miket::qm97::3314::red',
      documentType: 'match-scouting-entry',
      scopeKey: '2026miket',
      tombstone: false,
      payload: scoutingEntry({
        id: '2026miket::qm97::3314::red',
        matchKey: 'qm97',
        matchNumber: 97,
      }),
    },
  });
  const localExport = await createScoutingDataExport({ source: 'device-local' });
  assert.equal(localExport.scope.kind, 'device-local', 'local export identifies its source');
  assert.equal(
    localExport.scope.label,
    "Current device's local replica",
    'local export uses explicit replica wording'
  );
  assert.equal(
    localExport.scope.completeForRequestedScope,
    false,
    'local export never claims replica completeness'
  );
  assert.equal(
    localExport.warnings.unsyncedLocalChanges,
    1,
    'local export labels known queued scouting changes'
  );
  assert.equal(
    localExport.entries.some(entry => entry.id === '2026miket::qm21::3314::red'),
    true,
    'local export reads the current device replica without service access'
  );
  canonicalDocumentQueue.acknowledge([foreignExportQueueItem.id]);

  await attachClient('offline-import-client', artifact, adapter, ['2026miket']);
  await handleScoutingDataUpload(JSON.parse(JSON.stringify(localExport)), 'overwrite');
  const importedOfflineExport = await createScoutingDataExport({ source: 'device-local' });
  assert.deepEqual(
    importedOfflineExport.entries.map(entry => entry.id),
    localExport.entries.map(entry => entry.id),
    'Offline export/import persists the same scouting records while Remote sync is configured'
  );
  const offlineImportConnection = loadRemoteSyncConnection();
  assert.ok(offlineImportConnection);
  assert.equal(
    canonicalDocumentQueue
      .list({
        datasetId: offlineImportConnection.datasetId,
        deviceId: offlineImportConnection.deviceId,
        documentType: 'match-scouting-entry',
      })
      .some(item => item.documentId === '2026miket::qm21::3314::red'),
    true,
    'accepted offline JSON or QR imports enter the joined device outbox'
  );
  await syncScoutingEntries(adapter);
  await attachClient('offline-import-verifier', artifact, adapter, ['2026miket']);
  await syncScoutingEntries(adapter);
  assert.ok(
    __getRemoteSyncContractEntry('2026miket::qm21::3314::red'),
    'reconnect replay converges an imported offline record onto another joined device'
  );

  activateClient('local-export-client');
  let peerTransferPayload: { data: unknown; dataType: string } | undefined;
  let peerTransfer: ReturnType<typeof usePeerTransferPush> | undefined;
  function PeerTransferProbe() {
    peerTransfer = usePeerTransferPush({
      addToReceivedData: () => undefined,
      pushDataToAll: (data, dataType) => {
        peerTransferPayload = { data, dataType };
      },
    });
    return null;
  }
  renderToStaticMarkup(createElement(PeerTransferProbe));
  assert.ok(peerTransfer, 'Peer transfer exposes its public push flow');
  await peerTransfer.pushData('scouting', [
    { name: 'Peer receiver', channel: { readyState: 'open' } as RTCDataChannel },
  ]);
  assert.equal(peerTransferPayload?.dataType, 'scouting');
  assert.ok(peerTransferPayload, 'Peer transfer delivers a scouting payload to its transport');

  await attachClient('peer-transfer-receiver', artifact, adapter, ['2026miket']);
  await handleScoutingDataUpload(peerTransferPayload.data, 'overwrite');
  const importedPeerExport = await createScoutingDataExport({ source: 'device-local' });
  assert.deepEqual(
    importedPeerExport.entries.map(entry => entry.id),
    localExport.entries.map(entry => entry.id),
    'Peer transfer push and receive/import preserve scouting records alongside Remote sync'
  );
  const peerImportConnection = loadRemoteSyncConnection();
  assert.ok(peerImportConnection);
  assert.equal(
    canonicalDocumentQueue
      .list({
        datasetId: peerImportConnection.datasetId,
        deviceId: peerImportConnection.deviceId,
        documentType: 'match-scouting-entry',
      })
      .some(item => item.documentId === '2026miket::qm21::3314::red'),
    true,
    'accepted Peer transfer imports enter the same durable outbox'
  );
  await syncScoutingEntries(adapter);

  const scopedRemoteExport = await createScoutingDataExport(
    { source: 'scoped-online', eventKeys: ['2026miket'] },
    { adapter }
  );
  assert.deepEqual(
    scopedRemoteExport.scope,
    {
      kind: 'scoped-online',
      label: 'Selected events from Team dataset',
      completeForRequestedScope: true,
      eventKeys: ['2026miket'],
      allEvents: false,
    },
    'scoped online export labels the selected remote subset'
  );
  assert.equal(
    scopedRemoteExport.entries.some(entry => entry.eventKey.toLowerCase() === '2026oncmp'),
    false,
    'scoped online export excludes remote events outside its independent selection'
  );
  const allEventsScopedExport = await createScoutingDataExport(
    { source: 'scoped-online', eventKeys: [] },
    { adapter }
  );
  assert.equal(
    allEventsScopedExport.scope.kind === 'scoped-online' && allEventsScopedExport.scope.allEvents,
    true,
    'an all-events Event sync scope remains a valid scoped-export default'
  );

  const fullRemoteExport = await createScoutingDataExport({ source: 'full-online' }, { adapter });
  assert.deepEqual(
    fullRemoteExport.scope,
    {
      kind: 'full-online',
      label: 'Full Team dataset',
      completeForRequestedScope: true,
    },
    'full online export explicitly labels dataset-wide output'
  );
  assert.equal(
    fullRemoteExport.entries.some(entry => entry.eventKey.toLowerCase() === '2026oncmp'),
    true,
    'full online export includes scouting entries from every remote event'
  );
  assert.equal(
    fullRemoteExport.canonicalDocuments.some(document => document.documentType === 'scout-profile'),
    true,
    'full online export includes canonical Scout profiles, not only match scouting entries'
  );
  assert.deepEqual(
    loadRemoteSyncConnection()?.eventSyncScope.eventKeys,
    ['2026miket'],
    'remote export choices leave the device Event sync scope unchanged'
  );

  const exportScopeMarkup = renderToStaticMarkup(
    createElement(ScoutingExportScopePanel, {
      connected: true,
      source: 'scoped-online',
      eventKeysText: '2026miket',
      pendingUnsyncedChanges: 2,
      localWarningConfirmationRequired: true,
      remoteFailure: 'Service unavailable',
      onSourceChange: () => undefined,
      onEventKeysTextChange: () => undefined,
      onConfirmLocalExport: () => undefined,
      onUseLocalFallback: () => undefined,
    })
  );
  assert.match(exportScopeMarkup, /Current device&#x27;s local replica/);
  assert.match(exportScopeMarkup, /Selected events from Team dataset/);
  assert.match(exportScopeMarkup, /Full Team dataset/);
  assert.match(exportScopeMarkup, /leave blank when the current scope is all events/);
  assert.match(exportScopeMarkup, /may be incomplete/);
  assert.match(exportScopeMarkup, /2 queued unsynced scouting changes/);
  assert.match(exportScopeMarkup, /Continue with local export/);
  assert.match(exportScopeMarkup, /Scoped online export failed/);
  assert.match(exportScopeMarkup, /Export current device&#x27;s local replica instead/);

  const recoveryArtifactWithoutDevice = {
    protocolVersion: 1,
    backend: 'firebase',
    datasetId: dataset.datasetId,
    datasetName: dataset.displayName,
    cleanupCredentialId: unprovisionedCleanupCredential.credentialId,
    cleanupCredentialSecret: unprovisionedCleanupCredential.secret,
    firebase: { projectId: 'remote-sync-contract' },
  };
  assert.equal(
    parseDatasetCleanupProvisioningArtifact(JSON.stringify(recoveryArtifactWithoutDevice)).ok,
    false,
    'an operator recovery artifact is not itself a device cleanup grant'
  );
  assert.equal(
    parseDatasetCleanupProvisioningArtifact(
      JSON.stringify({
        ...recoveryArtifactWithoutDevice,
        provisionedDeviceId: joinedDeviceId,
      })
    ).ok,
    true,
    'Utilities can target a cleanup provisioning artifact to one joined device'
  );

  const ordinaryCleanupDevice = await adapter.joinDataset({
    datasetId: artifact.datasetId,
    credentialId: artifact.credentialId,
    credentialSecret: artifact.credentialSecret,
    deviceId: 'ordinary-cleanup-device',
    deviceDisplayName: 'Ordinary cleanup device',
  });
  await assert.rejects(
    () =>
      adapter.pushDocuments({
        datasetId: dataset.datasetId,
        deviceId: ordinaryCleanupDevice.deviceId,
        documents: [
          {
            documentType: 'match-scouting-entry',
            documentId: 'ordinary-member-forbidden-tombstone',
            tombstone: true,
            payload: null,
          },
        ],
      }),
    /Destructive shared deletion requires Cleanup authority/,
    'ordinary sync cannot bypass Cleanup authority with a Canonical tombstone'
  );
  const cleanupTarget = {
    documentType: 'match-scouting-entry' as const,
    documentId: '2026miket::qm1::3314::red',
  };
  await assert.rejects(
    () =>
      adapter.cleanupCanonicalDocuments({
        datasetId: dataset.datasetId,
        deviceId: ordinaryCleanupDevice.deviceId,
        targets: [cleanupTarget],
        reason: 'Remove invalid shared scouting entry',
      }),
    /does not have cleanup authority/,
    'ordinary joined devices cannot destructively clean shared documents'
  );

  const beforeCleanup = Date.now();
  const cleanupResult = await adapter.cleanupCanonicalDocuments({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
    targets: [cleanupTarget],
    reason: 'Remove invalid shared scouting entry',
  });
  assert.deepEqual(
    {
      cleanedDocumentCount: cleanupResult.cleanedDocuments.length,
      tombstone: cleanupResult.cleanedDocuments[0]?.tombstone,
      updatedByDeviceId: cleanupResult.cleanedDocuments[0]?.updatedByDeviceId,
      actorDeviceId: cleanupResult.event.actorDeviceId,
      actorDisplayName: cleanupResult.event.actorDisplayName,
      reason: cleanupResult.event.reason,
      occurredAfterRequest: cleanupResult.event.occurredAt >= beforeCleanup,
    },
    {
      cleanedDocumentCount: 1,
      tombstone: true,
      updatedByDeviceId: joinedDeviceId,
      actorDeviceId: joinedDeviceId,
      actorDisplayName: 'client-a',
      reason: 'Remove invalid shared scouting entry',
      occurredAfterRequest: true,
    },
    'cleanup authority creates an attributed replicated tombstone and audit event'
  );
  const overviewAfterCleanup = await adapter.getJoinedDatasetOverview({
    datasetId: dataset.datasetId,
    deviceId: ordinaryCleanupDevice.deviceId,
  });
  assert.deepEqual(
    overviewAfterCleanup.recentCleanupEvents[0],
    cleanupResult.event,
    'ordinary joined devices can see the recent attributed cleanup action'
  );
  const cleanupHistoryMarkup = renderToStaticMarkup(
    createElement(JoinedDatasetOverviewPanel, { overview: overviewAfterCleanup })
  );
  assert.match(cleanupHistoryMarkup, /Recently deleted records/);
  assert.match(cleanupHistoryMarkup, /client-a/);
  assert.match(cleanupHistoryMarkup, /Remove invalid shared scouting entry/);

  const retryCandidate = createScoutingEntrySyncDocumentCandidate(scoutingEntry());
  const afterCleanup = await adapter.pushDocuments({
    datasetId: dataset.datasetId,
    deviceId: ordinaryCleanupDevice.deviceId,
    documents: [
      retryCandidate,
      createScoutingEntrySyncDocumentCandidate(scoutingEntry({ id: 'other-batch-match' })),
    ],
  });
  assert.deepEqual(
    afterCleanup.committed.map(row => row.documentId),
    ['other-batch-match']
  );
  assert.deepEqual(afterCleanup.blockedByCleanup, cleanupResult.cleanedDocuments);
  assert.equal(afterCleanup.cursor, cleanupResult.cursor + 1);
  const rescout = {
    ...retryCandidate,
    rescoutAfterRevision: cleanupResult.cleanedDocuments[0]!.revision,
  };
  const submitRescout = () =>
    adapter.pushDocuments({
      datasetId: dataset.datasetId,
      deviceId: ordinaryCleanupDevice.deviceId,
      documents: [rescout],
    });
  const rescoutResult = await submitRescout();
  assert.equal(rescoutResult.committed[0]?.revision, rescout.rescoutAfterRevision + 1);
  assert.equal((await submitRescout()).cursor, rescoutResult.cursor);
  // The response was lost, so a later edit still names the original deletion.
  const editedRescout = { ...rescout, payload: { ...rescout.payload, ignoreForStats: true } };
  const submitEditedRescout = (deviceId: string) =>
    adapter.pushDocuments({ datasetId: dataset.datasetId, deviceId, documents: [editedRescout] });
  assert.equal(
    (await submitEditedRescout(joinedDeviceId)).blockedByCleanup?.length,
    1,
    'another device cannot replace an accepted rescout using the same deletion'
  );
  assert.equal(
    (await submitEditedRescout(ordinaryCleanupDevice.deviceId)).committed[0]?.revision,
    rescout.rescoutAfterRevision + 2
  );
  await adapter.cleanupCanonicalDocuments({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
    targets: [cleanupTarget],
  });
  assert.equal((await submitRescout()).blockedByCleanup?.length, 1);

  const revocationTarget = await adapter.joinDataset({
    datasetId: artifact.datasetId,
    credentialId: artifact.credentialId,
    credentialSecret: artifact.credentialSecret,
    deviceId: 'revocation-target',
    deviceDisplayName: 'Revocation target',
  });
  const targetedRevocation = await adapter.revokeJoinedDevice({
    datasetId: dataset.datasetId,
    actorDeviceId: joinedDeviceId,
    targetDeviceId: revocationTarget.deviceId,
  });
  assert.deepEqual(
    {
      targetDeviceId: targetedRevocation.device.deviceId,
      revoked: Boolean(targetedRevocation.device.revokedAt),
      eventType: targetedRevocation.event.eventType,
      actorDisplayName: targetedRevocation.event.actorDisplayName,
      eventTargetDeviceId: targetedRevocation.event.targetDeviceId,
      eventTargetDisplayName: targetedRevocation.event.targetDeviceDisplayName,
    },
    {
      targetDeviceId: revocationTarget.deviceId,
      revoked: true,
      eventType: 'device-revocation',
      actorDisplayName: 'client-a',
      eventTargetDeviceId: revocationTarget.deviceId,
      eventTargetDisplayName: revocationTarget.displayName,
    },
    'a cleanup-capable device creates an attributed event when revoking one joined device'
  );
  await assert.rejects(
    () =>
      adapter.pushDocuments({
        datasetId: dataset.datasetId,
        deviceId: revocationTarget.deviceId,
        documents: [],
      }),
    /revoked/,
    'a revoked device cannot push Remote sync writes'
  );
  await assert.rejects(
    () =>
      adapter.pullChanges({
        datasetId: dataset.datasetId,
        deviceId: revocationTarget.deviceId,
        afterCursor: 0,
      }),
    /revoked/,
    'a revoked device cannot pull Remote sync changes'
  );
  const overviewAfterTargetedRevocation = await adapter.getJoinedDatasetOverview({
    datasetId: dataset.datasetId,
    deviceId: ordinaryCleanupDevice.deviceId,
  });
  assert.equal(
    overviewAfterTargetedRevocation.joinedDevices.some(
      device => device.deviceId === revocationTarget.deviceId
    ),
    false,
    'targeted revocation leaves the target out of the active joined-device list'
  );
  assert.equal(
    overviewAfterTargetedRevocation.joinedDevices.some(
      device => device.deviceId === ordinaryCleanupDevice.deviceId
    ),
    true,
    'targeted revocation leaves unrelated devices joined'
  );
  assert.deepEqual(
    overviewAfterTargetedRevocation.recentDeviceRevocationEvents[0],
    targetedRevocation.event,
    'ordinary joined devices can see the recent attributed device revocation'
  );
  const revocationHistoryMarkup = renderToStaticMarkup(
    createElement(JoinedDatasetOverviewPanel, { overview: overviewAfterTargetedRevocation })
  );
  assert.match(revocationHistoryMarkup, /Recently disconnected devices/);
  assert.match(revocationHistoryMarkup, /Revocation target/);
  assert.match(revocationHistoryMarkup, /client-a/);
  const expiringCleanupCredential = await adapter.createCleanupCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId: 'operator',
    expiresAt: Date.now() + 20,
  });
  const expiringCleanupDevice = await adapter.joinDataset({
    datasetId: artifact.datasetId,
    credentialId: artifact.credentialId,
    credentialSecret: artifact.credentialSecret,
    deviceId: 'expiring-cleanup-device',
    deviceDisplayName: 'Expiring cleanup device',
  });
  const expiryRevocationTarget = await adapter.joinDataset({
    datasetId: artifact.datasetId,
    credentialId: artifact.credentialId,
    credentialSecret: artifact.credentialSecret,
    deviceId: 'expiry-revocation-target',
    deviceDisplayName: 'Expiry revocation target',
  });
  await adapter.provisionCleanupAuthority({
    datasetId: dataset.datasetId,
    deviceId: expiringCleanupDevice.deviceId,
    credentialId: expiringCleanupCredential.credentialId,
    credentialSecret: expiringCleanupCredential.secret,
    credentialExpiresAt: expiringCleanupCredential.expiresAt,
  });
  await new Promise(resolve => setTimeout(resolve, 30));
  await assert.rejects(
    () =>
      adapter.revokeJoinedDevice({
        datasetId: dataset.datasetId,
        actorDeviceId: expiringCleanupDevice.deviceId,
        targetDeviceId: expiryRevocationTarget.deviceId,
      }),
    /does not have cleanup authority/,
    'expired cleanup authority cannot revoke a joined device'
  );

  await attachClient('revoked-lifecycle-client', artifact, adapter);
  await syncScoutingEntries(adapter);
  const revokedLifecycleConnection = loadRemoteSyncConnection();
  assert.ok(revokedLifecycleConnection);
  const revokedPeriodEntry = scoutingEntry({
    id: '2026miket::qm77::3314::red',
    matchKey: 'qm77',
    matchNumber: 77,
  });
  await saveScoutingEntry(revokedPeriodEntry);
  const revokedPeriodProfile = {
    ...incomingScoutProfile,
    scout: { ...incomingScoutProfile.scout, name: 'Scout A' },
    predictions: incomingScoutProfile.predictions.map(prediction => ({
      ...prediction,
      id: 'revoked-' + prediction.id,
      scoutName: 'Scout A',
    })),
    achievements: incomingScoutProfile.achievements.map(achievement => ({
      ...achievement,
      achievementId: 'revoked-' + achievement.achievementId,
      scoutName: 'Scout A',
    })),
  } satisfies ScoutProfileSyncPayload;
  await requireActiveScoutProfilePort().saveLocalProfile(revokedPeriodProfile);
  assert.equal(canonicalDocumentQueue.list({ documentType: 'match-scouting-entry' }).length, 1);
  assert.equal(canonicalDocumentQueue.list({ documentType: 'scout-profile' }).length, 1);
  await adapter.revokeJoinedDevice({
    datasetId: dataset.datasetId,
    actorDeviceId: joinedDeviceId,
    targetDeviceId: revokedLifecycleConnection.deviceId,
  });
  await assert.rejects(
    () => syncScoutingEntries(adapter),
    /revoked/,
    'a revoked device is hard-disconnected on its next Remote sync attempt'
  );
  assert.equal(loadRemoteSyncConnection(), null, 'revocation removes the saved Remote sync join');
  assert.equal(
    canonicalDocumentQueue.list({ documentType: 'match-scouting-entry' }).length,
    0,
    'revocation discards queued scouting writes'
  );
  assert.equal(
    canonicalDocumentQueue.list({ documentType: 'scout-profile' }).length,
    0,
    'revocation discards queued Scout profile writes'
  );
  assert.deepEqual(
    __getRemoteSyncContractEntry(revokedPeriodEntry.id),
    revokedPeriodEntry,
    'revocation preserves local scouting data'
  );
  assert.deepEqual(
    await requireActiveScoutProfilePort().loadProfile(revokedPeriodProfile.scout.name),
    revokedPeriodProfile,
    'revocation preserves local Scout profile data'
  );
  disconnectRemoteSyncDeviceIfRevoked(
    new RemoteSyncDeviceRevokedError(
      revokedLifecycleConnection.datasetId,
      revokedLifecycleConnection.deviceId
    ),
    revokedLifecycleConnection
  );

  await attachClient('revoked-lifecycle-client', artifact, adapter, undefined, false);
  const rejoinedRecoveryConnection = loadRemoteSyncConnection();
  assert.ok(rejoinedRecoveryConnection);
  const rejoinedRecoveryDevice = await adapter.joinDataset(
    createJoinDatasetInput(artifact, rejoinedRecoveryConnection)
  );
  const afterDisconnectEntry = scoutingEntry({
    id: '2026miket::qm78::3314::red',
    matchKey: 'qm78',
    matchNumber: 78,
    timestamp: Date.now() + 1_000,
  });
  await saveScoutingEntry(afterDisconnectEntry);
  assert.ok(convergedScoutProfile);
  await adapter.pushDocuments({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
    documents: [
      createScoutProfileSyncDocumentCandidate({
        ...convergedScoutProfile,
        scout: { ...convergedScoutProfile.scout, lastUpdated: Date.now() },
      }),
    ],
  });
  await syncScoutingEntries(adapter);
  assert.notDeepEqual(
    await requireActiveScoutProfilePort().loadProfile('Scout A'),
    revokedPeriodProfile,
    'catch-up has replaced the identity-bound local profile before recovery preparation'
  );
  const preparedRecovery = await preparePostRejoinRecoveryBatch();
  assert.deepEqual(
    preparedRecovery.documents.map(document => document.documentId).sort(),
    [revokedPeriodEntry.id, afterDisconnectEntry.id, 'scout a'].sort(),
    'post-rejoin preparation combines discarded queued work with local changes made while disconnected'
  );
  assert.deepEqual(
    preparedRecovery.documents.find(document => document.documentType === 'scout-profile')?.payload,
    createScoutProfileSyncDocumentCandidate(revokedPeriodProfile).payload,
    'recovery retains revoked-period predictions and achievements despite catch-up before preparation'
  );
  const recoveryCanonicalProfile = {
    ...existingScoutProfile,
    scout: { ...existingScoutProfile.scout, name: 'Recovery Conflict Scout' },
    predictions: existingScoutProfile.predictions.map(prediction => ({
      ...prediction,
      scoutName: 'Recovery Conflict Scout',
    })),
    achievements: [],
  } satisfies ScoutProfileSyncPayload;
  await adapter.pushDocuments({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
    documents: [createScoutProfileSyncDocumentCandidate(recoveryCanonicalProfile)],
  });
  const conflictingRecoveryProfile = {
    ...recoveryCanonicalProfile,
    predictions: recoveryCanonicalProfile.predictions.map(prediction => ({
      ...prediction,
      predictedWinner: 'blue' as const,
    })),
  } satisfies ScoutProfileSyncPayload;
  const [submittedRecoveryBatch] = await submitPostRejoinRecoveryBatch(adapter, {
    datasetId: dataset.datasetId,
    revokedDeviceId: revokedLifecycleConnection.deviceId,
    documents: [
      {
        documentId: revokedPeriodEntry.id,
        documentType: 'match-scouting-entry',
        scopeKey: revokedPeriodEntry.eventKey.toLowerCase(),
        tombstone: false,
        payload: revokedPeriodEntry,
      },
      createScoutProfileSyncDocumentCandidate(conflictingRecoveryProfile),
    ],
  });
  assert.deepEqual(
    {
      revokedDeviceId: submittedRecoveryBatch.revokedDeviceId,
      submittedByDeviceId: submittedRecoveryBatch.submittedByDeviceId,
      status: submittedRecoveryBatch.status,
      entryStatuses: submittedRecoveryBatch.entries.map(entry => entry.status),
    },
    {
      revokedDeviceId: revokedLifecycleConnection.deviceId,
      submittedByDeviceId: rejoinedRecoveryDevice.deviceId,
      status: 'pending',
      entryStatuses: ['pending', 'pending'],
    },
    'a normally rejoined device can submit revoked-period work as a separate review batch'
  );
  await assert.rejects(
    () =>
      adapter.listRejoinRecoveryBatches({
        datasetId: dataset.datasetId,
        deviceId: rejoinedRecoveryDevice.deviceId,
      }),
    /cleanup authority/,
    'ordinary joined devices cannot inspect privileged rejoin recovery batches'
  );
  const pendingRecoveryBatches = await adapter.listRejoinRecoveryBatches({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
  });
  assert.deepEqual(
    pendingRecoveryBatches.map(batch => batch.batchId),
    [submittedRecoveryBatch.batchId],
    'a cleanup-capable device can inspect pending rejoin recovery batches'
  );
  const recoveryPreview = await adapter.previewRejoinRecoveryBatch({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
    batchId: submittedRecoveryBatch.batchId,
  });
  assert.deepEqual(
    recoveryPreview.entries.map(entry => entry.previewStatus),
    ['smart-merge', 'manual-conflict'],
    'privileged review previews normal smart merge and escalates only specific conflicts'
  );
  const preparationMarkup = renderToStaticMarkup(
    createElement(PostRejoinRecoveryPanel, {
      prepared: preparedRecovery,
      busy: false,
      onSubmit: () => undefined,
    })
  );
  assert.match(preparationMarkup, /3 entries saved on this device/);
  assert.match(preparationMarkup, /Send for review/);
  const partiallyApprovedRecovery = await adapter.reviewRejoinRecoveryBatch({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
    batchId: submittedRecoveryBatch.batchId,
    decisions: [
      {
        entryId: submittedRecoveryBatch.entries[0]!.entryId,
        action: 'approve',
        resolution: 'smart-merge',
      },
    ],
  });
  assert.deepEqual(
    {
      status: partiallyApprovedRecovery.status,
      entryStatuses: partiallyApprovedRecovery.entries.map(entry => entry.status),
    },
    {
      status: 'partially-reviewed',
      entryStatuses: ['imported', 'pending'],
    },
    'privileged review can approve only part of a recovery batch'
  );
  const heldRecovery = await adapter.reviewRejoinRecoveryBatch({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
    batchId: submittedRecoveryBatch.batchId,
    decisions: [
      {
        entryId: submittedRecoveryBatch.entries[1]!.entryId,
        action: 'reject',
      },
    ],
  });
  assert.deepEqual(
    {
      status: heldRecovery.status,
      entryStatuses: heldRecovery.entries.map(entry => entry.status),
    },
    {
      status: 'completed',
      entryStatuses: ['imported', 'held'],
    },
    'rejected recovery entries move to a separate holding state'
  );
  await refreshPostRejoinRecoveryBatchStatus(adapter);
  assert.deepEqual(
    loadRejectedRejoinRecoveryEntries().map(entry => entry.document.documentId),
    ['recovery conflict scout'],
    'the originating device refreshes rejected entries into its local holding area'
  );
  assert.deepEqual(
    prepareRejectedRejoinRecoveryEntries().documents.map(document => document.documentId),
    ['recovery conflict scout'],
    'held candidates remain available for an explicit later re-preparation path'
  );
  const originatingRecoveryConnection = loadRemoteSyncConnection();
  assert.ok(originatingRecoveryConnection);
  saveRemoteSyncConnection({
    ...originatingRecoveryConnection,
    deviceId: 'different-originating-device',
  });
  assert.deepEqual(
    loadRejectedRejoinRecoveryEntries(),
    [],
    'a joined device cannot see another originating device holding area'
  );
  saveRemoteSyncConnection({
    ...originatingRecoveryConnection,
    datasetId: 'different-team-dataset',
  });
  assert.deepEqual(
    loadRejectedRejoinRecoveryEntries(),
    [],
    'a joined Team dataset cannot see another Team dataset holding area'
  );
  saveRemoteSyncConnection(originatingRecoveryConnection);
  assert.deepEqual(
    loadRejectedRejoinRecoveryEntries().map(entry => entry.document.documentId),
    ['recovery conflict scout'],
    'the originating device regains only its own held recovery entries'
  );
  const reconsideredRecovery = await adapter.reconsiderRejectedRejoinEntries({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
    batchId: submittedRecoveryBatch.batchId,
    entryIds: [submittedRecoveryBatch.entries[1]!.entryId],
  });
  assert.deepEqual(
    {
      status: reconsideredRecovery.status,
      entryStatuses: reconsideredRecovery.entries.map(entry => entry.status),
    },
    {
      status: 'partially-reviewed',
      entryStatuses: ['imported', 'pending'],
    },
    'held recovery entries can be reconsidered later'
  );
  await refreshPostRejoinRecoveryBatchStatus(adapter);
  assert.deepEqual(
    loadRejectedRejoinRecoveryEntries(),
    [],
    'originating-device holding state clears when privileged reconsideration returns an entry to pending'
  );

  const serverLocalRevocationTarget = await adapter.joinDataset({
    datasetId: artifact.datasetId,
    credentialId: artifact.credentialId,
    credentialSecret: artifact.credentialSecret,
    deviceId: 'server-local-revocation-target',
    deviceDisplayName: 'Server-local revocation target',
  });
  const serverLocalRevocation = await adapter.revokeJoinedDeviceServerLocal({
    datasetId: dataset.datasetId,
    actorDeviceId: 'utilities-server-local',
    actorDisplayName: 'Utilities server-local operator',
    targetDeviceId: serverLocalRevocationTarget.deviceId,
  });
  assert.deepEqual(
    {
      targetDeviceId: serverLocalRevocation.device.deviceId,
      revoked: Boolean(serverLocalRevocation.device.revokedAt),
      eventType: serverLocalRevocation.event.eventType,
      actorDeviceId: serverLocalRevocation.event.actorDeviceId,
      actorDisplayName: serverLocalRevocation.event.actorDisplayName,
      eventTargetDeviceId: serverLocalRevocation.event.targetDeviceId,
    },
    {
      targetDeviceId: serverLocalRevocationTarget.deviceId,
      revoked: true,
      eventType: 'device-revocation',
      actorDeviceId: 'utilities-server-local',
      actorDisplayName: 'Utilities server-local operator',
      eventTargetDeviceId: serverLocalRevocationTarget.deviceId,
    },
    'the server-local path has ultimate authority and creates an attributed revocation event'
  );
  await assert.rejects(
    () =>
      adapter.pullChanges({
        datasetId: dataset.datasetId,
        deviceId: serverLocalRevocationTarget.deviceId,
        afterCursor: 0,
      }),
    /revoked/
  );

  const serverLocalCleanup = await adapter.cleanupCanonicalDocumentsServerLocal({
    datasetId: dataset.datasetId,
    actorDeviceId: 'utilities-server-local',
    actorDisplayName: 'Utilities server-local operator',
    targets: [
      {
        documentType: 'match-scouting-entry',
        documentId: '2026oncmp::qm3::3314::red',
      },
    ],
    reason: 'Server-local emergency cleanup',
  });
  assert.deepEqual(
    {
      cleanedDocumentCount: serverLocalCleanup.cleanedDocuments.length,
      actorDeviceId: serverLocalCleanup.event.actorDeviceId,
      actorDisplayName: serverLocalCleanup.event.actorDisplayName,
    },
    {
      cleanedDocumentCount: 1,
      actorDeviceId: 'utilities-server-local',
      actorDisplayName: 'Utilities server-local operator',
    },
    'the server-local privileged path can perform an attributed destructive shared action'
  );

  await adapter.deprovisionCleanupAuthority({
    datasetId: dataset.datasetId,
    deviceId: joinedDeviceId,
  });
  const overviewAfterDeprovision = await adapter.getJoinedDatasetOverview({
    datasetId: dataset.datasetId,
    deviceId: ordinaryCleanupDevice.deviceId,
  });
  assert.equal(
    overviewAfterDeprovision.cleanupCapableDevices.some(
      device => device.deviceId === joinedDeviceId
    ),
    false,
    'disconnect/reset deprovisioning removes stale visible cleanup authority'
  );
  await assert.rejects(
    () =>
      adapter.cleanupCanonicalDocuments({
        datasetId: dataset.datasetId,
        deviceId: joinedDeviceId,
        targets: [cleanupTarget],
      }),
    /does not have cleanup authority/,
    'a deprovisioned device cannot perform later destructive shared actions'
  );

  const beforeRestoreHealth = await adapter.getDatasetHealth(dataset.datasetId);
  const restoreResult = await adapter.restorePortableDatasetSnapshotServerLocal({
    datasetId: dataset.datasetId,
    snapshot: portableSnapshot,
    actorDeviceId: 'utilities-server-local',
    actorDisplayName: 'Utilities server-local operator',
    warningAccepted: true,
    typedDatasetName: dataset.displayName,
    reason: 'Undo accidental cleanup before qualification 12',
  });
  assert.equal(restoreResult.status, 'restored');
  if (restoreResult.status !== 'restored') {
    throw new Error('Expected the confirmed server-local restore to complete.');
  }
  assert.deepEqual(
    {
      safetySnapshotLabel: restoreResult.safetySnapshot?.snapshotLabel,
      restoredDocumentIds: restoreResult.restoredDocuments
        .filter(document => !document.tombstone)
        .map(document => document.documentId),
      cursorAdvanced: restoreResult.cursor > beforeRestoreHealth.currentCursor,
      eventType: restoreResult.event.eventType,
      snapshotId: restoreResult.event.snapshotId,
      snapshotLabel: restoreResult.event.snapshotLabel,
      actorDisplayName: restoreResult.event.actorDisplayName,
      reason: restoreResult.event.reason,
    },
    {
      safetySnapshotLabel: 'Pre-restore safety snapshot for ' + portableSnapshot.snapshotLabel,
      restoredDocumentIds: ['2026miket::qm1::3314::red'],
      cursorAdvanced: true,
      eventType: 'restore',
      snapshotId: portableSnapshot.snapshotId,
      snapshotLabel: portableSnapshot.snapshotLabel,
      actorDisplayName: 'Utilities server-local operator',
      reason: 'Undo accidental cleanup before qualification 12',
    },
    'confirmed restore replaces canonical state, keeps the cursor monotonic, and creates a safety snapshot'
  );
  const restoreChanges = await adapter.pullChanges({
    datasetId: dataset.datasetId,
    deviceId: ordinaryCleanupDevice.deviceId,
    afterCursor: beforeRestoreHealth.currentCursor,
  });
  assert.equal(
    restoreChanges.changes.some(
      change => change.documentId === '2026miket::qm1::3314::red' && !change.document.tombstone
    ),
    true,
    'joined devices can replay the restored canonical state from their existing cursor'
  );
  const overviewAfterRestore = await adapter.getJoinedDatasetOverview({
    datasetId: dataset.datasetId,
    deviceId: ordinaryCleanupDevice.deviceId,
  });
  assert.deepEqual(
    overviewAfterRestore.recentRestoreEvents[0],
    {
      eventId: restoreResult.event.eventId,
      actorDeviceId: 'utilities-server-local',
      actorDisplayName: 'Utilities server-local operator',
      occurredAt: restoreResult.event.occurredAt,
      snapshotId: portableSnapshot.snapshotId,
      snapshotLabel: portableSnapshot.snapshotLabel,
      reason: 'Undo accidental cleanup before qualification 12',
    },
    'ordinary joined devices see attributed restore identity and reason without routine backup events'
  );

  const globalRejoinReset = await adapter.resetDatasetForRejoinServerLocal({
    datasetId: dataset.datasetId,
    actorDeviceId: 'utilities-server-local',
    actorDisplayName: 'Utilities server-local operator',
    typedDatasetName: dataset.displayName,
  });
  assert.equal(globalRejoinReset.operation, 'global-rejoin-reset');
  assert.ok(
    globalRejoinReset.revokedDeviceIds.includes(ordinaryCleanupDevice.deviceId),
    'global rejoin reset revokes every active joined device'
  );
  assert.ok(
    globalRejoinReset.revokedJoinCredentialIds.includes(credential.credentialId),
    'global rejoin reset revokes every active join credential'
  );
  assert.notEqual(
    globalRejoinReset.replacementJoinCredential.credentialId,
    credential.credentialId,
    'global rejoin reset issues a replacement join credential'
  );
  await assert.rejects(
    () =>
      adapter.joinDataset({
        datasetId: artifact.datasetId,
        credentialId: artifact.credentialId,
        credentialSecret: artifact.credentialSecret,
        deviceId: 'old-artifact-after-global-reset',
        deviceDisplayName: 'Old artifact after global reset',
      }),
    /credential has been revoked/,
    'global rejoin reset invalidates old reusable join artifacts'
  );
  await assert.rejects(
    () =>
      adapter.pullChanges({
        datasetId: dataset.datasetId,
        deviceId: ordinaryCleanupDevice.deviceId,
        afterCursor: 0,
      }),
    /revoked/,
    'global rejoin reset hard-disconnects previously joined devices'
  );
  const rejoinedAfterGlobalReset = await adapter.joinDataset({
    datasetId: artifact.datasetId,
    credentialId: globalRejoinReset.replacementJoinCredential.credentialId,
    credentialSecret: globalRejoinReset.replacementJoinCredential.secret,
    deviceId: 'rejoined-after-global-reset',
    deviceDisplayName: 'Rejoined after global reset',
  });
  assert.equal(
    rejoinedAfterGlobalReset.deviceId,
    'rejoined-after-global-reset',
    'reauthorization after global reset uses the normal join flow with a new device identity'
  );

  const migrationAdapter = createInMemoryRemoteSyncAdapter();
  const migrationRestore = await migrationAdapter.restorePortableDatasetSnapshotServerLocal({
    datasetId: portableSnapshot.dataset.datasetId,
    snapshot: portableSnapshot,
    actorDeviceId: 'migration-server-local',
    actorDisplayName: 'Migration server-local operator',
    warningAccepted: true,
    typedDatasetName: portableSnapshot.dataset.displayName,
    reason: 'Move the Team dataset to a replacement deployment',
  });
  assert.equal(migrationRestore.status, 'restored');
  const migrationCredential = await migrationAdapter.createJoinCredential({
    datasetId: portableSnapshot.dataset.datasetId,
    operatorDeviceId: 'migration-server-local',
  });
  await migrationAdapter.joinDataset({
    datasetId: portableSnapshot.dataset.datasetId,
    credentialId: migrationCredential.credentialId,
    credentialSecret: migrationCredential.secret,
    deviceId: 'migration-client',
    deviceDisplayName: 'Migration client',
  });
  const migratedChanges = await migrationAdapter.pullChanges({
    datasetId: portableSnapshot.dataset.datasetId,
    deviceId: 'migration-client',
    afterCursor: 0,
  });
  assert.equal(
    migratedChanges.changes.some(
      change => change.documentId === '2026miket::qm1::3314::red' && !change.document.tombstone
    ),
    true,
    'a portable snapshot can seed a fresh deployment and replay to newly joined devices'
  );

  const profileDeletionAdapter = createInMemoryRemoteSyncAdapter();
  const profileDeletionFixture = await createContractDatasetFixture(profileDeletionAdapter, {
    displayName: 'Profile deletion contract',
    operatorDeviceId: 'profile-deletion-operator',
    projectId: 'profile-deletion-contract',
  });
  const recoveryActor = {
    datasetId: profileDeletionFixture.dataset.datasetId,
    actorDeviceId: 'profile-deletion-operator',
    actorDisplayName: 'Profile deletion operator',
  };
  const emptyProfileSnapshot =
    await profileDeletionAdapter.createPortableDatasetSnapshotServerLocal({
      ...recoveryActor,
      snapshotLabel: 'Before profiles existed',
    });
  await attachClient(
    'profile-deletion-writer',
    profileDeletionFixture.artifact,
    profileDeletionAdapter
  );
  await requireActiveScoutProfilePort().saveLocalProfile(existingScoutProfile);
  await syncScoutingEntries(profileDeletionAdapter);
  const beforeProfileCleanup = await profileDeletionAdapter.createPortableDatasetSnapshotServerLocal({
    ...recoveryActor,
    snapshotLabel: 'Before profile cleanup',
  });
  await attachClient(
    'profile-deletion-reader',
    profileDeletionFixture.artifact,
    profileDeletionAdapter
  );
  await syncScoutingEntries(profileDeletionAdapter);
  assert.ok(await requireActiveScoutProfilePort().loadProfile('Scout A'));
  await profileDeletionAdapter.cleanupCanonicalDocumentsServerLocal({
    ...recoveryActor,
    targets: [{ documentType: 'scout-profile', documentId: 'scout a' }],
    reason: 'Remove invalid profile',
  });
  // A pending local edit must not resurrect an explicitly cleaned profile.
  await requireActiveScoutProfilePort().saveLocalProfile(incomingScoutProfile);
  await syncScoutingEntries(profileDeletionAdapter);
  assert.equal(
    await requireActiveScoutProfilePort().loadProfile('Scout A'),
    undefined,
    'Cleanup tombstones delete replicated Scout profiles'
  );
  assert.equal(
    canonicalDocumentQueue.list({ documentType: 'scout-profile' }).length,
    0,
    'remote profile deletion does not requeue or resurrect the removed profile'
  );

  await requireActiveScoutProfilePort().saveLocalProfile(deliverableProfile);
  await syncScoutingEntries(profileDeletionAdapter);
  activateClient('profile-deletion-writer');
  await syncScoutingEntries(profileDeletionAdapter);
  assert.ok(await requireActiveScoutProfilePort().loadProfile('Deliverable Scout'));
  const profileRestore = await profileDeletionAdapter.restorePortableDatasetSnapshotServerLocal({
    ...recoveryActor,
    snapshot: emptyProfileSnapshot,
    warningAccepted: true,
    typedDatasetName: profileDeletionFixture.dataset.displayName,
    reason: 'Restore the dataset before any profiles existed',
  });
  assert.equal(profileRestore.status, 'restored');
  await syncScoutingEntries(profileDeletionAdapter);
  assert.deepEqual(
    await requireActiveScoutProfilePort().loadAllProfiles(),
    [],
    'restore tombstones remove profiles absent from the snapshot on joined clients'
  );

  const restoreBaselineEntry = scoutingEntry({
    id: 'restore-rollback-match',
    eventKey: '2026miket',
  });
  // Only an explicit restore can bring back the deleted Scout profile.
  const profileRetry = await profileDeletionAdapter.pushDocuments({
    datasetId: recoveryActor.datasetId,
    deviceId: loadRemoteSyncConnection()!.deviceId,
    documents: [createScoutProfileSyncDocumentCandidate(existingScoutProfile)],
  });
  assert.equal(profileRetry.blockedByCleanup?.[0]?.tombstone, true);
  await profileDeletionAdapter.restorePortableDatasetSnapshotServerLocal({
    ...recoveryActor,
    snapshot: beforeProfileCleanup,
    warningAccepted: true,
    typedDatasetName: profileDeletionFixture.dataset.displayName,
  });
  await syncScoutingEntries(profileDeletionAdapter);
  await saveScoutingEntry(restoreBaselineEntry);
  await syncScoutingEntries(profileDeletionAdapter);
  const rollbackSnapshot = await profileDeletionAdapter.createPortableDatasetSnapshotServerLocal({
    ...recoveryActor,
    snapshotLabel: 'Before correction',
  });
  await saveScoutingEntry({
    ...restoreBaselineEntry,
    timestamp: 5_000,
    lastCorrectedAt: 5_000,
    correctionCount: 2,
    comments: 'Incorrect correction',
  });
  await syncScoutingEntries(profileDeletionAdapter);
  assert.equal(__getRemoteSyncContractEntry(restoreBaselineEntry.id)?.correctionCount, 2);
  await saveScoutingEntry({
    ...restoreBaselineEntry,
    timestamp: 6_000,
    lastCorrectedAt: 6_000,
    correctionCount: 3,
    comments: 'Pending correction',
  });
  await requireActiveScoutProfilePort().saveLocalProfile(incomingScoutProfile);
  const rollbackResult = await profileDeletionAdapter.restorePortableDatasetSnapshotServerLocal({
    ...recoveryActor,
    snapshot: rollbackSnapshot,
    warningAccepted: true,
    typedDatasetName: profileDeletionFixture.dataset.displayName,
    reason: 'Undo incorrect correction',
  });
  assert.equal(rollbackResult.status, 'restored');
  const rollbackSync = await syncScoutingEntries(profileDeletionAdapter);
  assert.deepEqual(
    __getRemoteSyncContractEntry(restoreBaselineEntry.id),
    restoreBaselineEntry,
    'authoritative restore rolls back newer synced and queued local corrections'
  );
  assert.deepEqual(
    await requireActiveScoutProfilePort().loadProfile('Scout A'),
    createScoutProfileSyncDocumentCandidate(existingScoutProfile).payload,
    'authoritative restore replaces rather than merges a locally edited profile'
  );
  assert.equal(
    rollbackSync.pushedCount,
    0,
    'displaced local edits cannot immediately undo restore'
  );
}

await runContract();
console.log('Remote sync contract passed.');
