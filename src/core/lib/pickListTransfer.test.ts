import {
  loadPickLists,
  savePickLists,
  type PickList,
  type PickListRecord,
} from '@/core/lib/pickListStorage';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createPickListsPayload,
  describePayload,
  isPickListsPayload,
  mergePickLists,
  receivePickLists,
  type PickListsPayload,
} from './pickListTransfer';

const EVENT = '2027test';
const main = (teams: number[]): PickList => ({
  id: 'main',
  name: 'Primary Pick List',
  role: null,
  teams,
});
const defense = (teams: number[]): PickList => ({
  id: 'd',
  name: 'Defense',
  role: 'defense',
  teams,
});
const record = () => loadPickLists().record;
const save = (parts: Partial<PickListRecord>) =>
  savePickLists({ record: { ...record(), eventKey: EVENT, ...parts }, history: [] });
const summary = (lists = record().lists) => lists.map(({ name, teams }) => [name, teams]);

/** What the other device sends. */
let payload: PickListsPayload;
beforeEach(() => {
  save({
    lists: [main([1, 2, 3]), defense([4, 5]), { ...defense([]), id: 'e', name: 'Empty' }],
    notes: { 4: 'Tippy' },
    doNotPick: [9],
    backups: [7],
  });
  // Through JSON, as a file or QR code would.
  payload = JSON.parse(JSON.stringify(createPickListsPayload()));
  localStorage.clear();
});

describe('sending', () => {
  it('has the lists in order with their roles, and leaves out alliances and empty lists', () => {
    expect(payload).toEqual({
      type: 'pick-lists',
      version: 1,
      eventKey: EVENT,
      lists: [
        { name: 'Primary Pick List', role: null, isMain: true, teams: [1, 2, 3] },
        { name: 'Defense', role: 'defense', isMain: false, teams: [4, 5] },
      ],
      notes: { 4: 'Tippy' },
      doNotPick: [9],
    });
    expect(isPickListsPayload(payload)).toBe(true);
    expect(describePayload(payload)).toBe('2 lists, 1 note, 1 Do not pick mark');
  });

  it('is nothing without lists, notes or marks', () => {
    expect(createPickListsPayload()).toBeNull();
  });
});

describe('receiving', () => {
  it('fills an empty device, main list and all', () => {
    expect(receivePickLists(payload)).toMatch(`Added Primary Pick List, Defense for ${EVENT}.`);
    expect(summary()).toEqual([
      ['Primary Pick List', [1, 2, 3]],
      ['Defense', [4, 5]],
    ]);
    expect(record().lists[0]!.id).toBe('main');
    expect(record().lists[1]!.role).toBe('defense');
    expect(record()).toMatchObject({ notes: { 4: 'Tippy' }, doNotPick: [9] });
    expect(localStorage.getItem('eventKey')).toBe(EVENT);
  });

  it('adds beside lists that are here, and never changes them', () => {
    save({ lists: [main([3, 2]), defense([8])] });
    receivePickLists(payload);
    expect(summary()).toEqual([
      ['Primary Pick List', [3, 2]],
      ['Defense', [8]],
      ['Primary Pick List (received)', [1, 2, 3]],
      ['Defense (received)', [4, 5]],
    ]);
    expect(new Set(record().lists.map(({ id }) => id)).size).toBe(4);
  });

  it('adds nothing twice, but keeps a newer version as well', () => {
    save({ lists: [main([3, 2])] });
    localStorage.setItem('eventKey', EVENT);
    receivePickLists(payload);
    const before = JSON.stringify(loadPickLists());
    expect(receivePickLists(payload)).toBe(`You already have these pick lists for ${EVENT}.`);
    expect(JSON.stringify(loadPickLists())).toBe(before);

    const newer = { ...payload, lists: [{ ...payload.lists[0]!, teams: [2, 1, 3] }] };
    receivePickLists(newer);
    expect(summary().at(-1)).toEqual(['Primary Pick List (received 2)', [2, 1, 3]]);
  });

  it('keeps both notes, and marks from both', () => {
    save({ notes: { 4: 'Fast', 6: 'Mine' }, doNotPick: [8] });
    receivePickLists({ ...payload, lists: [] });
    expect(record()).toMatchObject({ notes: { 4: 'Fast / Tippy', 6: 'Mine' }, doNotPick: [8, 9] });
    receivePickLists({ ...payload, lists: [] });
    expect(record().notes[4]).toBe('Fast / Tippy');
  });

  it('is one change to undo', () => {
    save({ lists: [main([3])] });
    receivePickLists(payload);
    const { history } = loadPickLists();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      label: 'received lists',
      before: { lists: [{ teams: [3] }], notes: {}, doNotPick: [] },
    });
  });

  it('replaces lists for another event, until undone', () => {
    save({ eventKey: '2027old', lists: [main([3]), defense([8])], notes: { 8: 'Old' } });
    localStorage.setItem('eventKey', EVENT);
    expect(receivePickLists(payload)).toBe(
      `Added Primary Pick List, Defense for ${EVENT}. Your lists for 2027old were replaced. Undo on Pick Lists brings them back.`
    );
    expect(record()).toMatchObject({ eventKey: EVENT, notes: { 4: 'Tippy' } });
    expect(summary()).toEqual([
      ['Primary Pick List', [1, 2, 3]],
      ['Defense', [4, 5]],
    ]);
    expect(loadPickLists().history.at(-1)!.before).toMatchObject({
      eventKey: '2027old',
      lists: [{ teams: [3] }, { teams: [8] }],
      notes: { 8: 'Old' },
    });
  });

  it('keeps lists for another event if nothing arrived', () => {
    save({ eventKey: '2027old', lists: [main([3])] });
    receivePickLists({ ...payload, lists: [], notes: {}, doNotPick: [] });
    expect(record()).toMatchObject({ eventKey: '2027old', lists: [{ teams: [3] }] });
  });

  it('selects the event of the lists, even if they were here already', () => {
    const changed = 'Your event was changed to match.';
    localStorage.setItem('eventKey', '2027other');
    expect(receivePickLists(payload)).toBe(
      `Added Primary Pick List, Defense for ${EVENT}. ${changed}`
    );
    expect(localStorage.getItem('eventKey')).toBe(EVENT);

    localStorage.setItem('eventKey', '2027other');
    expect(receivePickLists(payload)).toBe(
      `You already have these pick lists for ${EVENT}. ${changed}`
    );
    expect(localStorage.getItem('eventKey')).toBe(EVENT);
  });

  it('refuses anything that is not a pick list file', () => {
    const [first] = payload.lists;
    const broken: unknown[] = [
      null,
      [],
      { ...payload, type: 'match-schedule' },
      { ...payload, version: 2 },
      { ...payload, version: undefined },
      { ...payload, eventKey: ' ' },
      { ...payload, lists: [{ ...first, isMain: undefined }] },
      { ...payload, lists: [{ ...first, teams: ['1'] }] },
      { ...payload, lists: [{ ...first, name: '' }] },
      { ...payload, notes: { 4: 5 } },
      { ...payload, doNotPick: undefined },
    ];
    expect(broken.map(isPickListsPayload)).toEqual(broken.map(() => false));
  });
});

it('changes no record it was given', () => {
  const own = { ...record(), lists: [main([3])] };
  const copy = JSON.stringify(own);
  mergePickLists(own, payload);
  expect(JSON.stringify(own)).toBe(copy);
});
