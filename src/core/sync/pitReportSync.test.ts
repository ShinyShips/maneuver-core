import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PitScoutingEntryBase } from '@/core/types/pit-scouting';
import { canonicalDocumentQueue } from './canonicalDocumentQueue';
import { updateEventSyncScope } from './eventSyncScope';
import {
  createFirebaseBackendConnection,
  serializeFirebaseJoinArtifact,
} from './firebase/firebaseArtifactCodec';
import { firebaseSupportedRemoteSyncBackend } from './firebase/firebaseSupportedBackend';
import { syncPitPhotos } from './pitPhotoSync';
import { configurePitReportSyncPort } from './pitReportSyncPort';
import { submitPostRejoinRecoveryBatch } from './rejoinRecoveryPreparation';
import { loadRecentSyncChanges } from './recentSyncChanges';
import {
  clearRemoteSyncConnection,
  createRemoteSyncConnection,
  loadRemoteSyncConnection,
  saveRemoteSyncConnection,
} from './remoteSyncConnection';
import { captureRescout } from './remoteSyncDocumentStatus';
import { syncScoutingEntries } from './remoteSyncEngine';
import { joinTeamDataset } from './remoteSyncJoinWorkflow';
import { configureScoutProfileSyncPort } from './scoutProfileSyncPort';
import {
  configureSupportedRemoteSyncBackend,
  type DatasetJoinInvitation,
} from './supportedRemoteSyncBackend';
import { createInMemoryPitReportSyncPort } from './testing/inMemoryPitReportSyncPort';
import { createInMemoryRemoteSyncAdapter } from './testing/inMemoryRemoteSyncAdapter';
import { createInMemoryScoutProfileSyncPort } from './testing/inMemoryScoutProfileSyncPort';
import type { JoinedDatasetClient } from './types';

const EVENT = '2026miket';
const DOCUMENT_ID = `${EVENT}:3314`;
const sharePhoto = async (photo: string) => `data:image/jpeg;base64,${btoa(photo)}`;

const report = (overrides: Partial<PitScoutingEntryBase> = {}): PitScoutingEntryBase => ({
  id: 'made-up-by-this-device',
  teamNumber: 3314,
  eventKey: EVENT,
  scoutName: 'Alex',
  timestamp: 1_000,
  gameData: {},
  ...overrides,
});

configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);

const config = {
  firebase: { projectId: 'pit', apiKey: 'key', authDomain: 'pit.example', appId: 'app' },
};

let adapter: ReturnType<typeof createInMemoryRemoteSyncAdapter>;
let invitation: DatasetJoinInvitation;
let rawArtifact: string;
let active: Device | undefined;

/** One simulated phone, with its own saved settings and pit reports. */
class Device {
  readonly port = createInMemoryPitReportSyncPort();
  private readonly profiles = createInMemoryScoutProfileSyncPort();
  private storage: Record<string, string> = {};
  deviceId = '';

  constructor(readonly name: string) {}

  use() {
    if (active === this) return;
    if (active) active.storage = { ...window.localStorage };
    window.localStorage.clear();
    Object.entries(this.storage).forEach(([key, value]) => localStorage.setItem(key, value));
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    active = this;
    configurePitReportSyncPort(this.port);
    configureScoutProfileSyncPort(this.profiles);
  }

  async join(eventKeys?: string[]) {
    this.use();
    const connection = createRemoteSyncConnection(invitation, {
      deviceDisplayName: this.name,
      eventKeys,
    });
    await adapter.joinDataset({
      datasetId: invitation.datasetId,
      credentialId: invitation.credentialId,
      credentialSecret: invitation.credentialSecret,
      deviceId: connection.deviceId,
      deviceDisplayName: this.name,
    });
    saveRemoteSyncConnection(connection);
    this.deviceId = connection.deviceId;
    return this;
  }

  async save(entry: PitScoutingEntryBase, options?: Parameters<Device['port']['saveLocal']>[1]) {
    this.use();
    await this.port.saveLocal(entry, options);
  }

  async edit(changes: Partial<PitScoutingEntryBase>) {
    const current = (await this.report())!;
    await this.save({ ...current, ...changes }, { isEdit: true });
  }

  async sync(client: JoinedDatasetClient = adapter) {
    this.use();
    return syncScoutingEntries(client);
  }

  /** Newest first, such as "received updated Team 3314 · Pit report from B". */
  recentChanges() {
    this.use();
    return loadRecentSyncChanges(loadRemoteSyncConnection()!).changes.map(change =>
      change.kind === 'download'
        ? `downloaded ${change.count}`
        : [change.kind, change.action, change.title, 'from', nameOf(change.deviceId)].join(' ')
    );
  }

  async syncWithPhotos(client: JoinedDatasetClient = adapter) {
    await this.sync(client);
    await syncPitPhotos(client, sharePhoto);
    await this.sync(client);
  }

  report() {
    this.use();
    return this.port.load(DOCUMENT_ID);
  }
}

const teamReport = () =>
  adapter
    .captureSnapshot(invitation.datasetId, 'check')
    .documents.find(document => document.documentId === DOCUMENT_ID);

async function makeLead(device: Device) {
  const credential = await adapter.createCleanupCredential({
    datasetId: invitation.datasetId,
    operatorDeviceId: 'operator',
  });
  await adapter.provisionCleanupAuthority({
    datasetId: invitation.datasetId,
    deviceId: device.deviceId,
    credentialId: credential.credentialId,
    credentialSecret: credential.secret,
  });
}

const deleteTeamReport = (lead: Device) =>
  adapter.cleanupCanonicalDocuments({
    datasetId: invitation.datasetId,
    deviceId: lead.deviceId,
    targets: [{ documentType: 'pit-scouting-entry', documentId: DOCUMENT_ID }],
  });

let a: Device;
let b: Device;

const nameOf = (deviceId: string) =>
  [a, b].find(device => device.deviceId === deviceId)?.name ?? 'unknown';

async function useNewTeamSpace(displayName: string) {
  const dataset = await adapter.createDataset({ displayName, operatorDeviceId: 'operator' });
  const credential = await adapter.createJoinCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId: 'operator',
  });
  invitation = {
    datasetId: dataset.datasetId,
    datasetName: displayName,
    credentialId: credential.credentialId,
    credentialSecret: credential.secret,
    supportedBackend: createFirebaseBackendConnection(config),
  };
  rawArtifact = serializeFirebaseJoinArtifact({ dataset, credential, config });
}

beforeEach(async () => {
  active = undefined;
  window.localStorage.clear();
  adapter = createInMemoryRemoteSyncAdapter();
  await useNewTeamSpace('Team');
  a = await new Device('A').join();
  b = await new Device('B').join();
});

describe('pit reports', () => {
  it('reach other devices, and cleared answers are cleared there too', async () => {
    await a.save(report({ notes: 'fast', weight: 110 }));
    await a.sync();
    await b.sync();
    expect(await b.report()).toMatchObject({ notes: 'fast', weight: 110, scoutName: 'Alex' });

    await b.edit({ notes: undefined, scoutName: 'Sam', timestamp: 2_000 });
    await b.sync();
    await a.sync();
    const updated = await a.report();
    expect(updated).toMatchObject({ id: 'made-up-by-this-device', scoutName: 'Sam', weight: 110 });
    expect(updated).not.toHaveProperty('notes');
  });

  it('from two offline scouts become one, with the newer answers and nothing lost', async () => {
    await a.save(report({ notes: 'older', weight: 110, gameData: { climb: true, intake: 'low' } }));
    await b.save(report({ scoutName: 'Sam', notes: 'newer', timestamp: 2_000, gameData: { intake: 'high' } }));
    await b.sync();
    await a.sync(); // The older report arrives last.
    await b.sync();

    const expected = {
      notes: 'newer',
      weight: 110,
      scoutName: 'Sam',
      timestamp: 2_000,
      gameData: { climb: true, intake: 'high' },
    };
    expect(await a.report()).toMatchObject(expected);
    expect(await b.report()).toMatchObject(expected);
    expect(teamReport()?.payload).toMatchObject({ ...expected, id: DOCUMENT_ID });
  });

  it('end up the same on both devices after both edit at once', async () => {
    await a.save(report({ notes: 'start', weight: 100 }));
    await a.sync();
    await b.sync();
    await a.edit({ weight: 120, timestamp: 2_000 });
    await b.edit({ notes: 'from B', timestamp: 3_000, programmingLanguage: 'Java' });
    await a.sync();
    await b.sync();
    await a.sync();
    const onA = { ...(await a.report()), id: '' };
    const onB = { ...(await b.report()), id: '' };
    expect(onA).toEqual(onB);
    expect(onA).toMatchObject({ notes: 'from B', programmingLanguage: 'Java' });
  });

  it('keep both devices’ autos, and the newest answers, when both add one offline', async () => {
    const auto = (id: string, updatedAt: number) => ({ id, name: id, actions: [], updatedAt });
    await a.save(report({ notes: 'first' }));
    await a.sync();
    await b.sync();

    // Match Strategy adds an auto without making the report look newer.
    await a.edit({ gameData: { reportedAutos: { a: auto('a', 9_000) } } });
    await b.edit({
      notes: 'newer',
      timestamp: 2_000,
      gameData: { reportedAutos: { b: auto('b', 2_000) } },
    });
    for (const device of [b, a, b]) await device.sync();

    for (const device of [a, b]) {
      expect(await device.report()).toMatchObject({
        notes: 'newer',
        gameData: { reportedAutos: { a: { name: 'a' }, b: { name: 'b' } } },
      });
    }
  });

  it('saved before joining are shared', async () => {
    const c = new Device('C');
    await c.save(report({ notes: 'before joining' }));
    await joinTeamDataset({ rawArtifact, deviceDefaults: { deviceDisplayName: 'C' } }, adapter);
    await c.sync();
    expect(teamReport()?.payload).toMatchObject({ notes: 'before joining' });
  });

  it('follow the device’s event setting', async () => {
    a.use();
    await updateEventSyncScope(['2026other']);
    await a.save(report());
    await a.sync();
    expect(teamReport()).toBeUndefined();

    await updateEventSyncScope(undefined);
    await a.sync();
    expect(teamReport()).toBeDefined();

    // Everything is shared, so narrowing the setting removes it without asking.
    expect(await updateEventSyncScope(['2026other'])).toMatchObject({
      status: 'applied',
      prunedRecordCount: 1,
    });
    expect(await a.report()).toBeUndefined();

    await b.save(report({ teamNumber: 254, robotPhoto: 'unshared' }));
    await b.sync();
    expect(await updateEventSyncScope(['2026other'])).toMatchObject({
      status: 'confirmation-required',
      unsyncedWriteCount: 1,
    });
  });

  it('that cannot be shared stay on the device without stopping the rest', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    a.use();
    await a.port.update('bad', () => report({ teamNumber: 0 }));
    await a.save(report({ teamNumber: 254, weight: '110' as unknown as number }));
    await a.save(report());
    await a.sync();
    expect(await canonicalDocumentQueue.list()).toHaveLength(0);
    expect(teamReport()).toBeDefined();
  });

  it('deleted by a lead stay deleted until the team is scouted again', async () => {
    await makeLead(b);
    await a.save(report({ notes: 'wrong robot' }));
    await a.sync();
    await deleteTeamReport(b);

    // An edit made before hearing about the deletion must not bring it back.
    await a.edit({ weight: 99, timestamp: 2_000 });
    await a.sync();
    expect(await a.report()).toBeUndefined();
    expect(teamReport()?.tombstone).toBe(true);

    await a.save(report({ notes: 'right robot', timestamp: 3_000 }), {
      rescout: captureRescout(DOCUMENT_ID, 'pit-scouting-entry'),
    });
    await a.sync();
    await b.sync();
    expect(await b.report()).toMatchObject({ notes: 'right robot' });
  });

  it('come back from a backup, with their photos', async () => {
    await makeLead(b);
    await a.save(report({ notes: 'saved', robotPhoto: 'photo' }));
    await a.syncWithPhotos();
    const backup = adapter.captureSnapshot(invitation.datasetId, 'backup');
    await deleteTeamReport(b);
    await a.sync();
    expect(await a.report()).toBeUndefined();

    adapter.publishRestore(backup);
    await a.syncWithPhotos();
    expect(await a.report()).toMatchObject({
      notes: 'saved',
      robotPhoto: await sharePhoto('photo'),
    });
  });

  it('from a disconnected device wait for review, and keep their photo', async () => {
    await makeLead(b);
    await a.sync();
    await adapter.revokeJoinedDevice({
      datasetId: invitation.datasetId,
      actorDeviceId: b.deviceId,
      targetDeviceId: a.deviceId,
    });
    await a.save(report({ notes: 'offline', robotPhoto: 'photo', timestamp: Date.now() + 1_000 }));
    await expect(a.sync()).rejects.toThrow(/revoked/);

    await a.join();
    await a.sync();
    expect(await a.report()).toBeUndefined();
    expect(teamReport()).toBeUndefined();

    const [batch] = await submitPostRejoinRecoveryBatch(adapter);
    await adapter.reviewRejoinRecoveryBatch({
      datasetId: invitation.datasetId,
      deviceId: b.deviceId,
      batchId: batch!.batchId,
      decisions: batch!.entries.map(({ entryId }) => ({
        entryId,
        action: 'approve',
        resolution: 'use-submitted',
      })),
    });
    await a.sync();
    expect(await a.report()).toMatchObject({ notes: 'offline', robotPhoto: 'photo' });
  });
});

describe('robot photos', () => {
  it('follow their report, and are never part of it', async () => {
    await a.save(report({ robotPhoto: 'photo' }));
    await a.sync();
    expect(teamReport()?.payload).not.toHaveProperty('robotPhotoId');
    await a.syncWithPhotos();
    expect(JSON.stringify(teamReport())).not.toContain('base64');

    await b.syncWithPhotos();
    const received = await b.report();
    expect(received).toMatchObject({ robotPhoto: await sharePhoto('photo') });
    expect(received).not.toHaveProperty('pendingPhotoId');

    // B's copy is the team's copy, so there is nothing to send back.
    const upload = vi.spyOn(adapter, 'uploadPitPhoto');
    await b.syncWithPhotos();
    await a.syncWithPhotos();
    expect(upload).not.toHaveBeenCalled();
    // A keeps its own original.
    expect(await a.report()).toMatchObject({ robotPhoto: 'photo' });
  });

  it('are replaced everywhere when a scout takes a new one', async () => {
    await a.save(report({ robotPhoto: 'first' }));
    await a.syncWithPhotos();
    await b.syncWithPhotos();
    await b.edit({ robotPhoto: 'second', robotPhotoId: undefined, timestamp: 2_000 });
    await b.syncWithPhotos();
    await a.syncWithPhotos();
    expect(await a.report()).toMatchObject({ robotPhoto: await sharePhoto('second') });
  });

  it('on a device are never removed by a report without one', async () => {
    await a.save(report({ robotPhoto: 'photo' }));
    await b.save(report({ notes: 'no photo', timestamp: 2_000 }));
    await b.sync();
    await a.sync();
    expect(await a.report()).toMatchObject({ notes: 'no photo', robotPhoto: 'photo' });
    await a.syncWithPhotos();
    await b.syncWithPhotos();
    expect(await b.report()).toMatchObject({ robotPhoto: await sharePhoto('photo') });
  });

  it('missing from one team space are still downloaded from another', async () => {
    const data = await sharePhoto('photo');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
    const photoId = [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
    const send = () => a.save(report({ robotPhotoId: photoId }));
    await send();
    await a.sync();
    await b.syncWithPhotos();
    expect(await b.report()).toMatchObject({ pendingPhotoId: photoId });

    await useNewTeamSpace('Another team');
    a = await new Device('A2').join();
    b = await new Device('B2').join();
    await a.save(report({ robotPhoto: 'photo' }));
    await a.syncWithPhotos();
    await b.syncWithPhotos();
    expect(await b.report()).toMatchObject({ robotPhoto: data });
  });

  it('of reports from another team space are never shared', async () => {
    await a.save(report({ robotPhoto: 'photo' }));
    await a.sync();

    await useNewTeamSpace('Another team');
    await a.join();
    const upload = vi.spyOn(adapter, 'uploadPitPhoto');
    await a.syncWithPhotos();
    expect(upload).not.toHaveBeenCalled();
    expect(teamReport()).toBeUndefined();
    expect(await a.report()).toMatchObject({ robotPhoto: 'photo' });
  });

  it('that cannot be read are skipped', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await a.save(report({ robotPhoto: 'broken' }));
    await a.save(report({ teamNumber: 254, robotPhoto: 'fine' }));
    await a.sync();
    await syncPitPhotos(adapter, async photo => {
      if (photo === 'broken') throw new Error('not a picture');
      return sharePhoto(photo);
    });
    expect(await a.port.load(`${EVENT}:254`)).toHaveProperty('robotPhotoId');
    expect(await a.report()).not.toHaveProperty('robotPhotoId');
  });
});

describe('recent changes', () => {
  const PIT = 'Team 3314 · Pit report';

  it('list what each device sent and received, without its own changes coming back', async () => {
    await a.save(report());
    expect(await a.sync()).toMatchObject({ pushedCount: 1, pulledCount: 0 });
    expect(await b.sync()).toMatchObject({ pushedCount: 0, pulledCount: 1 });
    await b.edit({ notes: 'from B', timestamp: 2_000 });
    await b.sync();
    await a.sync();
    await a.sync();

    expect(a.recentChanges()).toEqual([
      `received updated ${PIT} from B`,
      `sent added ${PIT} from A`,
    ]);
    expect(b.recentChanges()).toEqual([
      `sent updated ${PIT} from B`,
      `received added ${PIT} from A`,
    ]);
  });

  it('show a report and the photo that follows it as one change', async () => {
    const now = vi.spyOn(Date, 'now');
    try {
      now.mockReturnValue(1_000_000);
      await a.save(report({ robotPhoto: 'photo' }));
      await a.syncWithPhotos();
      await b.syncWithPhotos();
      expect(teamReport()?.revision).toBe(2);
      expect(a.recentChanges()).toEqual([`sent added ${PIT} from A`]);
      expect(b.recentChanges()).toEqual([`received added ${PIT} from A`]);

      now.mockReturnValue(1_000_000 + 10 * 60_000);
      await a.edit({ notes: 'later' });
      await a.sync();
      expect(a.recentChanges()).toEqual([`sent updated ${PIT} from A`, `sent added ${PIT} from A`]);
    } finally {
      now.mockRestore();
    }
  });

  it('name a deleted report', async () => {
    await makeLead(b);
    await a.save(report());
    await a.sync();
    await deleteTeamReport(b);
    await a.sync();
    expect(a.recentChanges()[0]).toBe(`received deleted ${PIT} from B`);
  });

  it('show a big download as one line, and keep only the latest changes', async () => {
    for (let team = 1; team <= 60; team += 1) await a.save(report({ teamNumber: team }));
    await a.sync();
    await b.sync();
    expect(b.recentChanges()).toEqual(['downloaded 60']);
    expect(a.recentChanges()).toHaveLength(50);
    expect(a.recentChanges()[0]).toContain('Team 60 ');
  });

  it('are listed once if the reply to an upload is lost', async () => {
    await a.save(report());
    const losesReply = Object.create(adapter, {
      pushDocuments: {
        value: async (input: Parameters<JoinedDatasetClient['pushDocuments']>[0]) => {
          await adapter.pushDocuments(input);
          throw new Error('Connection lost.');
        },
      },
    }) as JoinedDatasetClient;
    await expect(a.sync(losesReply)).rejects.toThrow('Connection lost.');
    await a.sync();
    expect(a.recentChanges().filter(line => line.includes('added'))).toEqual([
      `sent added ${PIT} from A`,
    ]);
  });

  it('never stop a sync, and are cleared on disconnect', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await a.save(report());
    const setItem = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (key.includes('recentChanges')) throw new Error('Storage is full.');
      setItem.call(this, key, value);
    });
    await a.sync();
    full.mockRestore();
    expect(teamReport()).toBeDefined();

    await b.sync();
    const connection = loadRemoteSyncConnection()!;
    expect(b.recentChanges()).toHaveLength(1);
    clearRemoteSyncConnection();
    expect(loadRecentSyncChanges(connection).changes).toEqual([]);
  });
});
