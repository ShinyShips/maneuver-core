import assert from 'node:assert/strict';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { saveSkippedScoutProfiles } from '@/core/sync/skippedScoutProfiles';
import { RemoteSyncRuntimeProvider } from '@/core/contexts/RemoteSyncRuntimeContext';
import { MemoryRouter } from 'react-router-dom';
import RemoteSyncPage from '@/core/pages/RemoteSyncPage';
import JSONDataTransferPage from '@/core/pages/JSONDataTransferPage';
import {
  __getInteractiveScoutingEntries,
  __setInteractiveScoutingEntries,
} from '@/core/db/database';
import {
  __getJoinInputs,
  __setAdmissionOutcome,
  __setPulledChanges,
  __setRejectOnlineReads,
} from '@/core/sync/remoteSyncClientFactory';
import { configureScoutProfileSyncPort } from '@/core/sync/scoutProfileSyncPort';
import { configureSupportedRemoteSyncBackend } from '@/core/sync/supportedRemoteSyncBackend';
import { firebaseSupportedRemoteSyncBackend } from '@/core/sync/firebase/firebaseSupportedBackend';
import { __queueJoinArtifactScan } from '@yudiel/react-qr-scanner';

const user = userEvent.setup({ document: window.document });
configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);
const downloads = (
  globalThis as typeof globalThis & {
    __remoteSyncInteractiveDownloads: Array<{ filename: string; href: string }>;
  }
).__remoteSyncInteractiveDownloads;
const disposeScoutProfilePort = configureScoutProfileSyncPort({
  async loadProfile() {
    return undefined;
  },
  async loadAllProfiles() {
    return [];
  },
  async applyRemoteProfile() {},
  async deleteRemoteProfile() {},
  async renameProfile() {},
  subscribeLocalChanges() {
    return () => undefined;
  },
});

const localEntry = {
  id: '2026nytr::qm1::3314::red',
  eventKey: '2026nytr',
  matchKey: '2026nytr_qm1',
  matchNumber: 1,
  teamNumber: 3314,
  allianceColor: 'red' as const,
  scoutName: 'Ada',
  timestamp: 100,
  gameData: { notes: 'preserve until confirmed' },
};
__setInteractiveScoutingEntries([localEntry]);

const joinArtifact = JSON.stringify({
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

__queueJoinArtifactScan(joinArtifact);
__setAdmissionOutcome('reject');

render(
  <RemoteSyncRuntimeProvider>
    <RemoteSyncPage />
  </RemoteSyncRuntimeProvider>
);

await user.click(screen.getByRole('button', { name: 'Scan queued join artifact' }));
await screen.findByText('Mechanical Mustangs 2026');
assert.equal(
  screen.getByLabelText('Events to sync').textContent,
  '2026miket',
  'scanning an invite fills in the recommended events'
);

const fileInput = document.querySelector('input[type="file"]');
assert.ok(fileInput instanceof HTMLInputElement, 'the onboarding flow exposes file import');
const replacementFile = new File([replacementArtifact], 'different-team.json', {
  type: 'application/json',
});
Object.defineProperty(replacementFile, 'text', {
  configurable: true,
  value: async () => replacementArtifact,
});
await user.upload(fileInput, replacementFile);
await screen.findByText('Different Team 2026');

const pastedArtifact = screen.getByLabelText('Invite text');
await user.clear(pastedArtifact);
await waitFor(() => {
  assert.equal(
    screen.queryByText('Different Team 2026'),
    null,
    'editing an invite clears the previous file review'
  );
});
assert.ok(
  screen.getByText('Your team name will appear here once you open an invite.'),
  'an invalidated review cannot retain attach controls'
);

fireEvent.change(pastedArtifact, { target: { value: joinArtifact } });
await user.click(screen.getByRole('button', { name: 'Check invite' }));
await screen.findByText('Mechanical Mustangs 2026');

const deviceNameInput = screen.getByLabelText('Device name');
await user.clear(deviceNameInput);
await user.type(deviceNameInput, 'Drive Team Tablet');
await user.click(screen.getByText('Enter event codes'));
const scopeInput = screen.getByLabelText('Event codes');
await user.clear(scopeInput);
await user.type(scopeInput, '2026miket, 2026nytr');

await user.click(screen.getByRole('button', { name: 'Join team space' }));
await waitFor(() => assert.equal(__getJoinInputs().length, 1));
await screen.findByText('Couldn’t join the team');
await screen.findByText(/ask your scouting lead for a new invite/i);
assert.equal(
  window.localStorage.getItem('maneuver.remoteSync.connection'),
  null,
  'remote admission rejection leaves the device unjoined'
);
assert.equal(__getJoinInputs()[0]?.deviceDisplayName, 'Drive Team Tablet');
assert.deepEqual(
  __getInteractiveScoutingEntries(),
  [localEntry],
  'remote admission rejection leaves local scouting data unchanged'
);

__setAdmissionOutcome('accept');
await user.clear(scopeInput);
await user.type(scopeInput, '2026miket');
const attemptsBeforeDestructiveScope = __getJoinInputs().length;
await user.click(screen.getByRole('button', { name: 'Join team space' }));
await screen.findByText('Joining will remove work from this device');
assert.match(screen.getByText(/discard 1 unsent change/i).textContent ?? '', /remove 1/i);
assert.equal(
  __getJoinInputs().length,
  attemptsBeforeDestructiveScope,
  'joining pauses before deleting work on this device'
);

const extraEntry = {
  ...localEntry,
  id: '2026nytr::qm2::3314::red',
  matchKey: '2026nytr_qm2',
  matchNumber: 2,
};
__setInteractiveScoutingEntries([localEntry, extraEntry]);
await user.click(screen.getByRole('button', { name: 'Remove work and join' }));
await screen.findByText(/discard 2 unsent changes/i);
assert.ok(screen.getByText(/your work changed/i));
assert.equal(__getJoinInputs().length, attemptsBeforeDestructiveScope);
assert.deepEqual(__getInteractiveScoutingEntries(), [localEntry, extraEntry]);

await user.click(screen.getByRole('button', { name: 'Remove work and join' }));
await screen.findByRole('heading', { name: 'Connected to Mechanical Mustangs 2026' });
assert.deepEqual(
  __getInteractiveScoutingEntries(),
  [],
  'confirmed Scope pruning removes the out-of-scope local record'
);
const storedConnection = JSON.parse(
  window.localStorage.getItem('maneuver.remoteSync.connection') ?? 'null'
);
assert.equal(storedConnection?.deviceDisplayName, 'Drive Team Tablet');
assert.deepEqual(storedConnection?.eventSyncScope?.eventKeys, ['2026miket']);

await screen.findByText('Team space status');
await screen.findByRole('heading', { name: 'Devices that can delete records' });
assert.ok(
  screen.getAllByText('Lead station').length > 0,
  'joined scouts retain read-only visibility into cleanup authority'
);
assert.equal(
  screen.queryByText('Provision cleanup authority'),
  null,
  'the scouting page cannot provision operator authority'
);

assert.equal(screen.queryByText('A scout profile couldn’t be synced'), null);
act(() => saveSkippedScoutProfiles(storedConnection.datasetId, ['sam']));
await screen.findByText('A scout profile couldn’t be synced');
assert.ok(screen.getByText('sam'), 'the notice names the broken profile');
act(() => saveSkippedScoutProfiles(storedConnection.datasetId, []));
await waitFor(() =>
  assert.equal(screen.queryByText('A scout profile couldn’t be synced'), null)
);

__setPulledChanges([
  {
    datasetId: storedConnection.datasetId,
    cursor: 1,
    documentId: 'broken',
    documentType: 'match-scouting-entry',
    revision: 1,
    changedAt: 1,
    operation: 'upsert',
    document: {
      datasetId: storedConnection.datasetId,
      documentId: 'broken',
      documentType: 'match-scouting-entry',
      scopeKey: '2026miket',
      revision: 1,
      updatedAt: 1,
      updatedByDeviceId: 'other',
      tombstone: false,
      payload: { id: 'broken', eventKey: '2026miket', teamNumber: 3314, matchNumber: 12 },
    },
  },
]);
await user.click(await screen.findByRole('button', { name: 'Sync now' }));
await screen.findByText('A broken report is stopping sync');
assert.ok(screen.getByText(/Team 3314 · Match 12/), 'the error names the report to delete');
assert.ok(screen.getByText(/unsent reports are safe/i));
assert.equal(screen.queryByText(/Check your connection/), null);
__setPulledChanges([]);
// The app retries after an error, and the button says "Syncing…" meanwhile.
await user.click(await screen.findByRole('button', { name: 'Sync now' }));
await waitFor(() =>
  assert.equal(screen.queryByText('A broken report is stopping sync'), null)
);
assert.equal(
  screen.queryByRole('button', { name: 'Delete selected shared documents' }),
  null,
  'the scouting page cannot perform operator cleanup'
);
assert.equal(
  screen.queryByRole('button', { name: 'Revoke selected device' }),
  null,
  'the scouting page cannot revoke joined devices'
);
assert.equal(
  screen.queryByLabelText('Joined device'),
  null,
  'the scouting page does not expose an operator revocation target'
);
assert.equal(
  screen.queryByRole('heading', { name: 'Recovery batch review' }),
  null,
  'the scouting page cannot review or adjudicate recovery batches'
);
assert.equal(
  screen.queryByRole('button', {
    name: /Use submitted|Approve smart merge|Hold entry|Reconsider held entry/,
  }),
  null,
  'the scouting page does not expose privileged recovery decisions'
);

cleanup();
document.body.replaceChildren();

__setInteractiveScoutingEntries([
  {
    ...localEntry,
    id: '2026miket::qm2::3314::blue',
    eventKey: '2026miket',
    matchKey: '2026miket_qm2',
    matchNumber: 2,
    allianceColor: 'blue',
    gameData: { notes: 'local fallback evidence' },
  },
]);
__setRejectOnlineReads(true);

render(<JSONDataTransferPage />, { wrapper: MemoryRouter });
await user.click(screen.getByRole('radio', { name: /Full Team dataset/i }));
await user.click(screen.getByRole('button', { name: /Download full team dataset as JSON/i }));
await screen.findByText('Online dataset export failed');
assert.equal(
  downloads.length,
  0,
  'a failed online export never silently creates a device-local export'
);
assert.ok(
  screen.getByText(/No local export was created automatically/i),
  'the failed online flow states that its output scope was not silently changed'
);

await user.click(
  screen.getByRole('button', { name: "Export current device's local replica instead" })
);
await screen.findByText("Before exporting this device's local replica");
assert.equal(
  (
    screen.getByRole('radio', {
      name: /Current device's local replica/i,
    }) as HTMLInputElement
  ).checked,
  true,
  'the explicit fallback changes the selected export scope to the local replica'
);
assert.equal(downloads.length, 0, 'the local completeness warning remains an explicit barrier');

await user.click(screen.getByRole('button', { name: 'Continue with local export' }));
await waitFor(() => assert.equal(downloads.length, 1));
assert.match(
  downloads[0]?.filename ?? '',
  /^ManeuverScoutingData-device-local-/,
  'the confirmed fallback creates a clearly device-local export'
);

cleanup();
disposeScoutProfilePort();
console.log('Remote sync interactive UI contract passed.');
