import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PitScoutingEntryBase } from '@/core/types/pit-scouting';
import { deletedAuto, readReportedAutos, type ReportedAuto } from '@/core/field-map/reportedAutos';
import { isPitVisit } from '@/core/lib/pitReportMerge';
import { importPitScoutingData } from '@/core/lib/pitScoutingUtils';
import { deletePitScoutingEntry, pitDB, savePitScoutingEntry, saveReportedAuto } from './database';
import { createPitReportSyncAdapter } from './pitReportSyncAdapter';

const DOCUMENT_ID = '2026miket:3314';
const saved: PitScoutingEntryBase = {
  id: 'saved',
  teamNumber: 3314,
  eventKey: '2026miket',
  scoutName: 'Alex',
  timestamp: 1_000,
  notes: 'fast',
  weight: 110,
  robotPhoto: 'photo',
  robotPhotoId: 'shared',
  gameData: {},
};
const reports = () => pitDB.pitScoutingData.toArray();
const port = createPitReportSyncAdapter();

beforeEach(async () => {
  await pitDB.pitScoutingData.clear();
  await pitDB.heldPhotos.clear();
  await pitDB.pitScoutingData.put(saved);
});

describe('saving a pit report', () => {
  it('for a team that already has one adds to it instead of making a second', async () => {
    const second = { ...saved, notes: undefined, robotPhoto: undefined, robotPhotoId: undefined };
    await savePitScoutingEntry({
      ...second, id: 'second', eventKey: '2026MIKET', weight: 120, timestamp: 2_000,
    });
    expect(await reports()).toEqual([{ ...saved, weight: 120, timestamp: 2_000 }]);
  });

  it('after opening it replaces it, so answers can be cleared', async () => {
    await savePitScoutingEntry(
      { ...saved, notes: undefined, timestamp: 2_000 },
      { editedFrom: saved.timestamp }
    );
    expect((await reports())[0]?.notes).toBeUndefined();
    expect(await reports()).toMatchObject([{ id: 'saved', robotPhotoId: 'shared' }]);
  });

  it('that a teammate changed since it was opened keeps their answers', async () => {
    await port.update(DOCUMENT_ID, current => ({
      ...current!, programmingLanguage: 'Java', timestamp: 1_500,
    }));
    await savePitScoutingEntry(
      { ...saved, weight: 130, timestamp: 2_000 },
      { editedFrom: saved.timestamp }
    );
    expect(await reports()).toMatchObject([{ weight: 130, programmingLanguage: 'Java' }]);
  });

  it('with a new photo forgets which shared photo it had', async () => {
    await savePitScoutingEntry(
      { ...saved, robotPhoto: 'new', timestamp: 2_000 },
      { editedFrom: saved.timestamp }
    );
    const [report] = await reports();
    expect(report?.robotPhoto).toBe('new');
    expect(report).not.toHaveProperty('robotPhotoId');
  });
});

describe('the pit report sync adapter', () => {
  it('announces changes made on this device, but not synced ones', async () => {
    const listener = vi.fn();
    const unsubscribe = port.subscribeLocalChanges(listener);
    await port.update(DOCUMENT_ID, current => ({ ...current!, notes: 'from the team' }));
    expect(listener).not.toHaveBeenCalled();

    await savePitScoutingEntry({ ...saved, timestamp: 2_000 }, { editedFrom: saved.timestamp });
    expect(listener).toHaveBeenLastCalledWith(
      expect.objectContaining({ operation: 'upsert', isEdit: true })
    );
    await deletePitScoutingEntry('saved');
    expect(listener).toHaveBeenLastCalledWith({ operation: 'delete', documentId: DOCUMENT_ID });
    unsubscribe();
  });

  it('deletes nothing if the copy cannot be saved, and otherwise holds the photo', async () => {
    await expect(
      port.remove([DOCUMENT_ID], () => {
        throw new Error('storage full');
      })
    ).rejects.toThrow('storage full');
    expect(await reports()).toHaveLength(1);

    await port.remove([DOCUMENT_ID], () => undefined, { holdPhotos: true });
    expect(await reports()).toHaveLength(0);
    expect(await port.takeHeldPhoto(DOCUMENT_ID, 999)).toBeUndefined();
    expect(await port.takeHeldPhoto(DOCUMENT_ID, saved.timestamp)).toBe('photo');
    expect(await port.takeHeldPhoto(DOCUMENT_ID, saved.timestamp)).toBeUndefined();
  });
});

describe('reported autos', () => {
  const auto = (id: string, name: string, updatedAt: number): ReportedAuto => ({
    id,
    name,
    updatedAt,
    actions: [{ id: 'start', type: 'start', position: { x: 0.4, y: 0.3 }, timestamp: 1 }],
  });
  const names = async () =>
    Object.values(readReportedAutos((await reports())[0]?.gameData)).map(({ name }) => name);
  const team = { teamNumber: 3314, eventKey: '2026MIKET', scoutName: 'Sam' };

  it('are added without changing whose report it is or how new it is', async () => {
    await saveReportedAuto(team, auto('a', 'Two piece', 5_000));
    await saveReportedAuto(team, auto('b', 'Three piece', 5_000));
    expect(await names()).toEqual(['Two piece', 'Three piece']);
    expect(await reports()).toMatchObject([
      { id: 'saved', scoutName: 'Alex', timestamp: 1_000, notes: 'fast', robotPhoto: 'photo' },
    ]);
  });

  it('survive a pit form that was open when they were added', async () => {
    await saveReportedAuto(team, auto('a', 'Two piece', 5_000));
    // The form still has the report from before.
    await savePitScoutingEntry(
      { ...saved, notes: 'slow', timestamp: 6_000 },
      { editedFrom: saved.timestamp }
    );
    expect(await names()).toEqual(['Two piece']);
    expect(await reports()).toMatchObject([{ notes: 'slow' }]);
  });

  it('do not make a report count as a visit to the pit', async () => {
    await pitDB.pitScoutingData.clear();
    await saveReportedAuto(team, auto('a', 'Two piece', 5_000));
    expect((await reports()).map(isPitVisit)).toEqual([false]);
    await savePitScoutingEntry({ ...saved, id: 'visit', gameData: {}, timestamp: 6_000 });
    expect((await reports()).map(isPitVisit)).toEqual([true]);
    expect(await names()).toEqual(['Two piece']);
  });

  it('do not make older answers look newer than a correction', async () => {
    await pitDB.pitScoutingData.clear();
    // Drawn before any real report reached this device.
    await saveReportedAuto(team, auto('a', 'Two piece', 5_000));
    const answers = { ...saved, robotPhoto: undefined, robotPhotoId: undefined };
    await savePitScoutingEntry({ ...answers, id: 'first', weight: 120, timestamp: 1_000 });
    await savePitScoutingEntry({
      ...answers, id: 'correction', scoutName: 'Carol', weight: 115, timestamp: 2_000,
    });
    expect(await reports()).toMatchObject([{ scoutName: 'Carol', weight: 115, timestamp: 2_000 }]);
    expect(await names()).toEqual(['Two piece']);
  });

  it('do not become a visit when they are imported', async () => {
    const incoming = {
      id: 'autos',
      ...team,
      eventKey: '2026other',
      timestamp: 5_000,
      gameData: { reportedAutos: { a: auto('a', 'Two piece', 5_000) } },
    };
    const lastUpdated = 5_000;
    const result = await importPitScoutingData({ entries: [incoming], lastUpdated });
    expect(result).toMatchObject({ imported: 1, seededFromPrevious: 0 });
    const find = async () => (await reports()).find(({ eventKey }) => eventKey === '2026other')!;
    expect(isPitVisit(await find())).toBe(false);
    // A real report still starts from the last visit, and not from the autos.
    const visit = { ...incoming, id: 'visit', eventKey: '2026third', timestamp: 6_000, gameData: {} };
    await importPitScoutingData({ entries: [visit], lastUpdated });
    expect((await reports()).find(({ id }) => id === 'visit')).toMatchObject({ notes: 'fast' });
  });

  it('can be deleted, changed and brought back when the other clock was ahead', async () => {
    const fromFastClock = auto('a', 'Two piece', Date.now() + 300_000);
    await saveReportedAuto(team, fromFastClock);
    await saveReportedAuto(team, deletedAuto(fromFastClock));
    const current = async () => readReportedAutos((await reports())[0]?.gameData).a;
    expect(await current()).toMatchObject({ deleted: true });
    await saveReportedAuto(team, auto('a', 'Two piece again', Date.now()));
    expect(await current()).toMatchObject({ name: 'Two piece again' });
    expect(await current()).not.toHaveProperty('deleted');
  });

  it('stay deleted when an older copy comes back', async () => {
    const old = auto('a', 'Two piece', 5_000);
    await saveReportedAuto(team, old);
    await saveReportedAuto(team, deletedAuto(old));
    await savePitScoutingEntry({
      ...saved,
      id: 'other',
      timestamp: 9_000,
      gameData: { reportedAutos: { a: old } },
    });
    expect(readReportedAutos((await reports())[0]?.gameData).a).toMatchObject({
      deleted: true,
      actions: [],
    });
  });
});
