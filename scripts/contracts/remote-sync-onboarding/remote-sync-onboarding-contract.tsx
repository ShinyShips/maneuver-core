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
import { loadRemoteSyncConnection } from '@/core/sync/remoteSyncConnection';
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
  'the primary QR scanner feeds scanned artifacts into Join review'
);

scannerIntake = reduceJoinArtifactIntake(scannerIntake, {
  type: 'edit-draft',
  rawArtifact: replacementArtifact,
});
assert.equal(
  scannerIntake.reviewedArtifact,
  null,
  'editing pasted JSON invalidates the previously displayed Join review'
);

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
  'the scout-facing Join review omits backend, project, and secret-bearing identity'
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
assert.match(joinedPageMarkup, /Joined to Mechanical Mustangs 2026/);
assert.doesNotMatch(
  joinedPageMarkup,
  /Join artifact|Scan join QR|Review artifact/,
  'joined devices render the joined workspace instead of onboarding controls'
);
