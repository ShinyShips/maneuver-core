import { CreateFromBackup } from '@/utilities/CreateFromBackup';
import assert from 'node:assert/strict';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRecoveryPanel } from '@/utilities/BrowserRecoveryPanel';
import { makeBackup, serializeBackup } from '@/core/sync/browserBackup';
import type { RestoreReview } from '@/core/sync/types';
import { backupDigest, type BrowserRestoreStore } from '@/core/sync/browserRestore';

const user = userEvent.setup();
const dataset = {
  datasetId: 'team',
  displayName: 'Robotics',
  createdAt: 1,
  createdByDeviceId: 'console',
};
const capture = {
  dataset,
  source: 'project',
  version: null,
  cutoff: 100,
  cursor: 0,
  documents: [],
};
let activated = 0;
let staged = 0;
const record = {
  datasetId: 'team',
  documentId: 'a',
  documentType: 'match-scouting-entry' as const,
  scopeKey: '2026test',
  revision: 3,
  updatedByDeviceId: 'scout',
  updatedAt: 123,
  tombstone: false,
  payload: { comments: 'From backup' },
};
const item: RestoreReview = {
  datasetId: 'team',
  id: 'one',
  group: 'offline',
  version: 'v1',
  current: record,
  proposed: { ...record, payload: { comments: 'From field' } },
};
let reviewed = '';
const original = makeBackup(capture);
const digest = await backupDigest(original);
let previous: string | undefined;
const store: BrowserRestoreStore = {
  unfinished: async () => [
    {
      datasetId: 'team',
      id: 'resume-id',
      snapshotLabel: 'Last match',
      state: 'sealed',
      sourceVersion: null,
      digest,
      safetyCursor: 0,
    },
  ],
  discard: async () => {
    throw new Error('Unexpected discard');
  },
  reviews: {
    list: async () => (reviewed ? [] : [item]),
    decide: async (selected, decision) => {
      assert.equal(selected, item);
      reviewed = decision;
    },
  },
  source: 'project',
  operatorId: 'owner',
  capture: async () => capture,
  readChanges: async () => [],
  read: async () => ({ ...capture, datasetId: 'team' }),
  stage: async (_source, _id, _label, _rows, _conflicts, point) => {
    previous = point?.previousId;
    return { id: String(++staged), datasetId: 'team' };
  },
  activate: async () => {
    activated++;
    return 'activated';
  },
  abandon: async () => {},
};
const downloads: string[] = [];
URL.createObjectURL = () => 'blob:test';
URL.revokeObjectURL = () => {};
HTMLAnchorElement.prototype.click = function () {
  downloads.push(this.download);
};
const view = render(
  <BrowserRecoveryPanel store={store} target={dataset} disabled={false} refresh={() => {}} />
);
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
await user.click(button('Backup & Restore'));
await user.click(button('Download backup'));
await waitFor(() => assert.match(downloads[0]!, /^maneuver-backup-/));
const json = serializeBackup(original);
const file = new File([json], 'backup.json', { type: 'application/json' });
Object.defineProperty(file, 'text', { value: async () => json });
const upload = () => user.upload(screen.getByLabelText(/Choose a JSON backup/), file);
await upload();
const start = 'Start restore and download safety backup';
await screen.findByText(start);
assert.ok(button(start).disabled);
await user.click(button('Cancel'));
assert.equal(staged, 0);
await user.click(button('Check unfinished restores'));
await user.click(await screen.findByText('Resume restore'));
await upload();
await user.type(await screen.findByLabelText(/Type Robotics exactly/), 'Robotics');
await user.click(button(start));
await screen.findByText('Replace team data');
assert.match(downloads[1]!, /^maneuver-safety-backup-/);
assert.ok(button('Replace team data').disabled);
assert.equal(staged, 0);
await user.click(screen.getByLabelText(/I confirmed/));
await user.click(button('Replace team data'));
await screen.findByText(/Restore completed/);
assert.equal(activated, 1);
assert.equal(previous, 'resume-id');
await user.click(button('Check pending edits'));
await screen.findByText(/From backup/);
await screen.findByText(/From field/);
await user.click(button('Use submitted edit'));
assert.equal(reviewed, '');
await user.click(button('Confirm replacement'));
await waitFor(() => assert.equal(reviewed, 'accept'));
await screen.findByText(/No pending edits/);
view.unmount();
let imports = 0;
const createView = render(
  <CreateFromBackup
    destination="destination"
    busy={false}
    onCancel={() => {}}
    onCreate={selected => {
      assert.equal(selected.snapshot.dataset.datasetId, 'team');
      imports++;
    }}
  />
);
const picker = screen.getByLabelText('Select a browser backup');
const invalid = new File(['{}'], 'bad.json', { type: 'application/json' });
Object.defineProperty(invalid, 'text', { value: async () => '{}' });
await user.upload(picker, invalid);
await screen.findByRole('alert');
assert.equal(imports, 0);
await user.upload(picker, file);
await screen.findByText(/Robotics/);
assert.equal(imports, 0);
assert.ok(screen.getByText(/destination/));
await user.click(button('Create new space and get QR code'));
assert.equal(imports, 1);
createView.unmount();
let resumed = '';
render(
  <CreateFromBackup
    destination="destination"
    busy={false}
    onCancel={() => {}}
    onCreate={(_, id) => {
      resumed = id ?? '';
    }}
    recovery={{
      pendingImports: async () => [
        { datasetId: 'unfinished', displayName: 'Robotics', createdAt: 1, discarding: false },
      ],
      discardImport: async () => {},
    }}
  />
);
await user.click(button('Check unfinished imports'));
await user.click(await screen.findByText('Resume import'));
await user.upload(screen.getByLabelText('Select a browser backup'), file);
await user.click(await screen.findByText('Finish import and get QR code'));
assert.equal(resumed, 'unfinished');
console.log('Browser recovery UI contract passed.');
