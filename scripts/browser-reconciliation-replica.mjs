// Loaded by Playwright in an isolated browser context with real IndexedDB,
// localStorage and Firebase Auth persistence. No background sync timer.
import { getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { db, saveScoutingEntry } from '@/core/db/database';
import { configureStrategySnapshotBuilder } from '@/core/lib/strategySnapshotCache';
import { submitMatchData } from '@/core/lib/submitMatch';
import { makeBackup } from '@/core/sync/browserBackup';
import { prepareRestore } from '@/core/sync/browserRestore';
import { canonicalDocumentQueue } from '@/core/sync/canonicalDocumentQueue';
import { createFirebaseBackendConnection } from '@/core/sync/firebase/firebaseArtifactCodec';
import { createFirebaseScoutRemoteSyncClient } from '@/core/sync/firebase/firebaseRemoteSyncAdapter';
import { firebaseSupportedRemoteSyncBackend } from '@/core/sync/firebase/firebaseSupportedBackend';
import { createFirebaseUtilitiesBackend } from '@/core/sync/firebase/firebaseUtilitiesBackend';
import {
  createJoinDatasetInput,
  createRemoteSyncConnection,
  loadRemoteSyncConnection,
  saveRemoteSyncConnection,
} from '@/core/sync/remoteSyncConnection';
import { syncScoutingEntries } from '@/core/sync/remoteSyncEngine';
import { configureScoutProfileSyncPort } from '@/core/sync/scoutProfileSyncPort';
import { configureSupportedRemoteSyncBackend } from '@/core/sync/supportedRemoteSyncBackend';
import { createInMemoryScoutProfileSyncPort } from '@/core/sync/testing/inMemoryScoutProfileSyncPort';
import { matchScoutingPayload } from './remote-sync-document-fixtures.mjs';

const config = {
  firebase: { projectId: 'demo-browser-ui', apiKey: 'local-dev-api-key', appId: 'browser-ui' },
  authEmulator: { host: '127.0.0.1', port: 19095 },
  firestoreEmulator: { host: '127.0.0.1', port: 18084 },
};
const owner = createFirebaseUtilitiesBackend({ ...config, appName: 'replica-owner' });
const scout = createFirebaseScoutRemoteSyncClient({ ...config, appName: 'replica-scout' });
const id = '2026miket::qm1::3314::red';
const cleanup = datasetId =>
  owner.ownerAccess.client.cleanupCanonicalDocuments({
    datasetId,
    deviceId: 'team-owner',
    targets: [{ documentType: 'match-scouting-entry', documentId: id }],
  });
configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);
configureScoutProfileSyncPort(createInMemoryScoutProfileSyncPort());
configureStrategySnapshotBuilder(() => ({}));
await Promise.all(
  ['replica-owner', 'replica-scout'].map(name => getAuth(getApp(name)).authStateReady())
);

export async function queueCorrection() {
  await owner.createEmulatorOperator('replica@example.test', 'local-test-password');
  const operatorDeviceId = 'console';
  const dataset = await owner.operator.createDataset({ displayName: 'Replica', operatorDeviceId });
  const { datasetId } = dataset;
  const invite = await owner.operator.createJoinCredential({ datasetId, operatorDeviceId });
  const invitation = {
    datasetId,
    datasetName: dataset.displayName,
    credentialId: invite.credentialId,
    credentialSecret: invite.secret,
    supportedBackend: createFirebaseBackendConnection(config),
  };
  const connection = createRemoteSyncConnection(invitation, { deviceDisplayName: 'Reader' });
  await scout.joinDataset(createJoinDatasetInput(invitation, connection));
  saveRemoteSyncConnection(connection);
  const original = matchScoutingPayload(id, { comments: 'Original' });
  await saveScoutingEntry(original);
  await syncScoutingEntries(scout);
  const file = makeBackup(await owner.versions.capture(datasetId));
  await saveScoutingEntry({
    ...original,
    isCorrected: true,
    correctionCount: 1,
    comments: 'Offline',
  });
  await cleanup(datasetId);
  const repair = await prepareRestore(owner.versions, dataset, file, dataset.displayName);
  await repair.commit('saved');
  return (await canonicalDocumentQueue.list()).length;
}

export async function loseReviewResponse() {
  await syncScoutingEntries({
    ...scout,
    async submitRestoreEdit(...args) {
      await scout.submitRestoreEdit(...args);
      throw new Error('Lost browser review response');
    },
  });
}

export async function queueRescout() {
  const { datasetId } = loadRemoteSyncConnection();
  await syncScoutingEntries(scout);
  const result = {
    local: (await db.scoutingData.get(id)).comments,
    reviews: (await owner.versions.reviews.list(datasetId)).map(
      row => row.proposed.payload.comments
    ),
  };
  await cleanup(datasetId);
  await syncScoutingEntries(scout);
  await submitMatchData({
    inputs: {
      eventKey: '2026miket',
      matchNumber: '1',
      matchType: 'qm',
      selectTeam: '3314',
      alliance: 'red',
      scoutName: 'Reader',
      startPosition: [true],
    },
    noShow: true,
  });
  return { ...result, queued: (await canonicalDocumentQueue.list()).length };
}

export async function checkRescout() {
  const { datasetId } = loadRemoteSyncConnection();
  await syncScoutingEntries(scout);
  await syncScoutingEntries(scout);
  const live = await owner.versions.read(datasetId);
  return {
    noShow: live.documents[0].payload.noShow,
    revision: live.documents[0].revision,
    reviews: (await owner.versions.reviews.list(datasetId)).length,
    queued: (await canonicalDocumentQueue.list()).length,
  };
}
