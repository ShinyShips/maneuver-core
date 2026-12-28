import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  MemoryStorage,
  installBrowserTestEnvironment,
} from '../../remote-sync-test-browser-env.mjs';
import {
  __getRemoteSyncOnboardingEntries,
  __setRemoteSyncOnboardingEntries,
} from '@/core/db/database';
import {
  clearRemoteSyncConnection,
  loadRemoteSyncConnection,
} from '@/core/sync/remoteSyncConnection';
import { canonicalDocumentQueue } from '@/core/sync/canonicalDocumentQueue';
import {
  markRemoteSyncDocumentsSynced,
  rememberAppliedDocument,
} from '@/core/sync/remoteSyncDocumentStatus';
import { configureScoutProfileSyncPort } from '@/core/sync/scoutProfileSyncPort';
import { createInMemoryScoutProfileSyncPort } from '@/core/sync/testing/inMemoryScoutProfileSyncPort';
import { configureSupportedRemoteSyncBackend } from '@/core/sync/supportedRemoteSyncBackend';
import { firebaseSupportedRemoteSyncBackend } from '@/core/sync/firebase/firebaseSupportedBackend';
import { createFirebaseBackendConnection } from '@/core/sync/firebase/firebaseArtifactCodec';
import {
  inspectJoinArtifact,
  joinTeamDataset,
  createJoinArtifactIntakeState,
  reduceJoinArtifactIntake,
} from '@/core/sync/remoteSyncJoinWorkflow';
import { provisionCleanupAuthorityFromArtifact } from '@/core/sync/remoteSyncCleanupWorkflow';
import { JoinArtifactReviewPanel } from '@/core/components/remote-sync/RemoteSyncOnboarding';
import { JoinArtifactScanner } from '@/core/components/remote-sync/JoinArtifactScanner';
import RemoteSyncPage from '@/core/pages/RemoteSyncPage';
import { __emitJoinArtifactScan } from '@yudiel/react-qr-scanner';

const storage = new MemoryStorage();
installBrowserTestEnvironment(storage);
configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);

const localEntries = [
  {
    id: 'local-entry',
    eventKey: '2026miket',
    timestamp: 100,
    gameData: { score: 12 },
  },
];
__setRemoteSyncOnboardingEntries(localEntries);

const artifact = JSON.stringify({
  protocolVersion: 1,
  backend: 'firebase',
  datasetId: 'dataset-3314',
  datasetName: 'Mechanical Mustangs 2026',
  credentialId: 'join-credential',
  credentialSecret: 'join-secret',
  firebase: { projectId: 'maneuver-team-3314' },
  recommendedDefaults: { scopeKey: '2026miket', queueMode: 'local-first' },
});
const replacementArtifact = JSON.stringify({
  protocolVersion: 1,
  backend: 'firebase',
  datasetId: 'dataset-9999',
  datasetName: 'Different Team 2026',
  credentialId: 'other-credential',
  credentialSecret: 'other-secret',
  firebase: { projectId: 'maneuver-team-9999' },
  recommendedDefaults: { scopeKey: '2026nytr', queueMode: 'local-first' },
});

let scannerIntake = createJoinArtifactIntakeState();
renderToStaticMarkup(
  createElement(JoinArtifactScanner, {
    onArtifactScanned: rawArtifact => {
      scannerIntake = reduceJoinArtifactIntake(scannerIntake, {
        type: 'review-artifact',
        rawArtifact,
      });
    },
  })
);
__emitJoinArtifactScan(artifact);
assert.equal(
  scannerIntake.reviewedArtifact?.review.datasetId,
  'dataset-3314',
  'scanning a QR code opens the team review'
);

scannerIntake = reduceJoinArtifactIntake(scannerIntake, {
  type: 'edit-draft',
  rawArtifact: replacementArtifact,
});
assert.equal(scannerIntake.reviewedArtifact, null, 'editing an invite clears the previous review');

const cleanupConnection = {
  connectionVersion: 2 as const,
  datasetId: 'dataset-3314',
  datasetName: 'Mechanical Mustangs 2026',
  supportedBackend: createFirebaseBackendConnection({
    firebase: { projectId: 'maneuver-team-3314' },
  }),
  deviceId: 'cleanup-device',
  deviceDisplayName: 'Cleanup tablet',
  eventSyncScope: { mode: 'all' as const, eventKeys: [] },
  joinedAt: 100,
  queueState: 'ready' as const,
};
const cleanupArtifact = JSON.stringify({
  protocolVersion: 1,
  backend: 'firebase',
  datasetId: 'dataset-3314',
  datasetName: 'Mechanical Mustangs 2026',
  cleanupCredentialId: 'cleanup-credential',
  cleanupCredentialSecret: 'cleanup-secret',
  provisionedDeviceId: 'cleanup-device',
  firebase: { projectId: 'maneuver-team-3314' },
});
let provisionedInput: unknown;
await provisionCleanupAuthorityFromArtifact(cleanupConnection, cleanupArtifact, {
  async provisionCleanupAuthority(input) {
    provisionedInput = input;
    return {
      datasetId: input.datasetId,
      deviceId: input.deviceId,
      credentialId: input.credentialId,
      provisionedAt: 101,
    };
  },
});
assert.deepEqual(
  provisionedInput,
  {
    datasetId: 'dataset-3314',
    deviceId: 'cleanup-device',
    credentialId: 'cleanup-credential',
    credentialSecret: 'cleanup-secret',
    credentialExpiresAt: undefined,
  },
  'the Maneuver cleanup workflow validates the artifact and provisions through a backend-neutral interface'
);
await assert.rejects(
  () =>
    provisionCleanupAuthorityFromArtifact(
      cleanupConnection,
      cleanupArtifact.replace('maneuver-team-3314', 'other-project'),
      {
        async provisionCleanupAuthority() {
          throw new Error('the adapter must not be reached for a mismatched artifact');
        },
      }
    ),
  /does not match this joined device/,
  'backend-specific artifact identity matching stays behind the Maneuver cleanup workflow seam'
);

const rejectingAdmission = {
  async joinDataset() {
    throw new Error('Dataset join credential has been revoked.');
  },
};

await assert.rejects(
  () =>
    joinTeamDataset(
      {
        rawArtifact: artifact,
        deviceDefaults: {
          deviceDisplayName: 'Scout tablet',
          eventKeys: ['2026miket'],
        },
      },
      rejectingAdmission
    ),
  /revoked/,
  'remote admission rejection is surfaced to the Join-first onboarding flow'
);
assert.equal(
  loadRemoteSyncConnection(),
  null,
  'rejected remote admission does not commit local joined state'
);
assert.deepEqual(
  __getRemoteSyncOnboardingEntries(),
  localEntries,
  'rejected remote admission leaves local scouting data unchanged'
);

const inspected = inspectJoinArtifact(artifact);
assert.equal(inspected.ok, true, 'a valid reusable join artifact can be reviewed');
if (!inspected.ok) throw new Error(inspected.error);
const reviewMarkup = renderToStaticMarkup(
  createElement(JoinArtifactReviewPanel, { review: inspected.review })
);
assert.match(reviewMarkup, /Mechanical Mustangs 2026/);
assert.match(reviewMarkup, /2026miket/);
assert.doesNotMatch(
  reviewMarkup,
  /firebase|project|credential|maneuver-team-3314/i,
  'the team review omits private connection details'
);

storage.setItem(
  'maneuver.remoteSync.connection',
  JSON.stringify({
    connectionVersion: 2,
    datasetId: 'dataset-3314',
    datasetName: 'Mechanical Mustangs 2026',
    supportedBackend: createFirebaseBackendConnection({
      firebase: { projectId: 'maneuver-team-3314' },
    }),
    deviceId: 'joined-device',
    deviceDisplayName: 'Scout tablet',
    eventSyncScope: { mode: 'selected', eventKeys: ['2026miket'] },
    joinedAt: 100,
    queueState: 'ready',
  })
);
assert.equal(loadRemoteSyncConnection()?.deviceId, 'joined-device');
const joinedPageMarkup = renderToStaticMarkup(createElement(RemoteSyncPage));
assert.match(joinedPageMarkup, /Connected to Mechanical Mustangs 2026/);
assert.doesNotMatch(
  joinedPageMarkup,
  /Open invite file|Scan your team’s QR code|Check invite/,
  'joined devices render the joined workspace instead of onboarding controls'
);

// Joining shares work this device already has, but never another space's records.
storage.clear();
const match = (id: string, input: object = {}) => ({
  id,
  eventKey: '2026miket',
  matchKey: 'qm1',
  matchNumber: 1,
  teamNumber: 3314,
  allianceColor: 'red' as const,
  scoutName: 'Ann Lee',
  timestamp: 100,
  gameData: {},
  ...input,
});
const profile = (name: string) => ({
  scout: {
    name,
    stakes: 0,
    stakesFromPredictions: 0,
    totalPredictions: 0,
    correctPredictions: 0,
    currentStreak: 0,
    longestStreak: 0,
    detailedCommentsCount: 0,
    createdAt: 1,
    lastUpdated: 1,
  },
  predictions: [],
  achievements: [],
});
const profiles = createInMemoryScoutProfileSyncPort();
const releaseProfiles = configureScoutProfileSyncPort(profiles);
await profiles.saveLocalProfile(profile('Ann Lee'));
await profiles.saveLocalProfile(profile('Other Team Scout'));
const admission = {
  async joinDataset(input: { datasetId: string; deviceId: string; deviceDisplayName: string }) {
    return {
      datasetId: input.datasetId,
      deviceId: input.deviceId,
      displayName: input.deviceDisplayName,
      joinedAt: 200,
    };
  },
};
const join = (eventKeys: string[] | undefined = ['2026miket'], client = admission) =>
  joinTeamDataset(
    { rawArtifact: artifact, deviceDefaults: { deviceDisplayName: 'Tablet', eventKeys } },
    client
  );
const queued = async () =>
  (
    await canonicalDocumentQueue.list({
      datasetId: 'dataset-3314',
      deviceId: loadRemoteSyncConnection()?.deviceId,
    })
  )
    .map(item => item.documentId)
    .sort();

const otherSpace = { ...cleanupConnection, datasetId: 'other-space', deviceId: 'other-device' };
markRemoteSyncDocumentsSynced('other-space', ['other-synced', 'scout-profile:other team scout']);
await rememberAppliedDocument(otherSpace, {
  datasetId: 'other-space',
  documentId: 'other-edited',
  documentType: 'match-scouting-entry',
  scopeKey: '2026miket',
  revision: 1,
  updatedAt: 1,
  updatedByDeviceId: 'other-device',
  tombstone: false,
  payload: match('other-edited'),
});
const otherPending = match('other-pending');
await canonicalDocumentQueue.enqueue({
  datasetId: 'other-space',
  deviceId: 'other-device',
  documentId: otherPending.id,
  documentType: 'match-scouting-entry',
  operation: 'upsert',
  document: {
    documentId: otherPending.id,
    documentType: 'match-scouting-entry',
    scopeKey: '2026miket',
    tombstone: false,
    payload: otherPending,
  },
});
__setRemoteSyncOnboardingEntries([
  match('before-join', { comments: undefined }),
  match('other-synced'),
  match('other-edited', { comments: 'edited' }),
  otherPending,
  ...(localEntries as ReturnType<typeof match>[]),
]);
await assert.rejects(() => join(undefined, rejectingAdmission), /revoked/);
assert.deepEqual(await queued(), [], 'a rejected join queues nothing');
assert.equal((await join()).status, 'joined');
assert.deepEqual(
  await queued(),
  ['ann lee', 'before-join'],
  'joining queues valid local work and leaves records from another space alone'
);
assert.equal((await canonicalDocumentQueue.list({ datasetId: 'other-space' })).length, 1);

// Rejoining the same space sends only work that changed while disconnected.
const joined = loadRemoteSyncConnection()!;
await canonicalDocumentQueue.discardDevice(joined.datasetId, joined.deviceId);
for (const id of ['before-join', 'edited-offline']) {
  markRemoteSyncDocumentsSynced(joined.datasetId, [id]);
  await rememberAppliedDocument(joined, {
    datasetId: joined.datasetId,
    documentId: id,
    documentType: 'match-scouting-entry',
    scopeKey: '2026miket',
    revision: 1,
    updatedAt: 1,
    updatedByDeviceId: joined.deviceId,
    tombstone: false,
    payload: match(id),
  });
}
markRemoteSyncDocumentsSynced(joined.datasetId, ['no-fingerprint', 'scout-profile:ann lee']);
clearRemoteSyncConnection();
__setRemoteSyncOnboardingEntries([
  match('before-join'),
  match('edited-offline', { comments: 'changed' }),
  match('no-fingerprint'),
  match('new-offline'),
]);
await join();
assert.notEqual(loadRemoteSyncConnection()!.deviceId, joined.deviceId);
assert.deepEqual(await queued(), ['edited-offline', 'new-offline']);

// Work held for a reviewer after a revocation must not upload as ordinary work.
storage.clear();
storage.setItem(
  'maneuver.remoteSync.rejoinRecoveryContext',
  JSON.stringify({
    datasetId: 'another-revoked-space',
    revokedDeviceId: 'old',
    detectedAt: 1,
    queuedDocuments: [
      {
        documentId: 'held',
        documentType: 'match-scouting-entry',
        scopeKey: '2026miket',
        tombstone: false,
        payload: match('held'),
      },
    ],
    queuedScoutNames: [],
  })
);
__setRemoteSyncOnboardingEntries([match('held'), match('free')]);
await join();
assert.ok(!(await queued()).includes('held'));
assert.ok((await queued()).includes('free'));
releaseProfiles();
