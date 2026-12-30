import { placeTeam } from '@/core/lib/allianceSelection';
import {
  loadFormedAlliances,
  PICK_LISTS_KEY,
  type PickListRecord,
} from '@/core/lib/pickListStorage';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePickLists } from './usePickLists';

const open = (eventKey = '2027test') =>
  renderHook(({ event }) => usePickLists(event), { initialProps: { event: eventKey } });

const pick = (team: number) => (record: PickListRecord) => ({
  ...record,
  selection: placeTeam(record.selection, team),
});
const rank =
  (...teams: number[]) =>
  (record: PickListRecord) => ({
    ...record,
    lists: record.lists.map((list, index) => (index === 0 ? { ...list, teams } : list)),
  });

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('pick lists on this device', () => {
  it('starts with an empty main list, and saves nothing until something changes', () => {
    const { record, undoLabel } = open().result.current;
    expect(record.lists).toEqual([
      { id: 'main', name: 'Primary Pick List', role: null, teams: [] },
    ]);
    expect(undoLabel).toBeNull();
    expect(localStorage).toHaveLength(0);
  });

  it('brings everything back after a reload in the middle of round 2, with Undo', () => {
    const first = open();
    act(() => first.result.current.change('list', rank(3010, 3006)));
    act(() => first.result.current.setNote(3006, 'Great defense, tippy'));
    for (let team = 1; team <= 20; team += 1)
      act(() => first.result.current.change(`${team}`, pick(team)));
    const before = first.result.current.record;
    expect(before.selection.turn).toEqual({ round: 2, alliance: 4 });
    first.unmount();

    const { result } = open();
    expect(result.current.record).toEqual(before);
    expect(result.current.undoLabel).toBe('20');
    act(() => result.current.undo());
    expect(result.current.record.selection.turn).toEqual({ round: 2, alliance: 5 });
    expect(result.current.undoLabel).toBe('19');
  });

  it('undoes one change at a time, and keeps notes written since', () => {
    const { result } = open();
    act(() => {
      result.current.change('3010 added', rank(3010));
      result.current.change('1002 to 1', pick(1002));
    });
    act(() => result.current.setNote(3010, 'Slow to climb'));
    act(() => result.current.undo());
    expect(result.current.record.selection.alliances[0]![0]).toBeNull();
    expect(result.current.record.lists[0]!.teams).toEqual([3010]);
    expect(result.current.record.notes).toEqual({ 3010: 'Slow to climb' });
    act(() => result.current.undo());
    expect(result.current.record.lists[0]!.teams).toEqual([]);
    expect(result.current.undoLabel).toBeNull();
    act(() => result.current.undo());
  });

  it('has nothing to undo after a change that did nothing', () => {
    const { result } = open();
    act(() => result.current.change('nothing', record => ({ ...record })));
    expect(result.current.undoLabel).toBeNull();
  });

  it('is for the event it was started at, until it is empty again', () => {
    const { result, rerender } = open('2027one');
    expect(result.current.record.eventKey).toBe('');
    act(() => result.current.change('list', rank(1)));
    rerender({ event: '2027two' });
    act(() => result.current.change('list', rank(1, 2)));
    expect(result.current.record).toMatchObject({
      eventKey: '2027one',
      lists: [{ teams: [1, 2] }],
    });

    act(() => result.current.undo());
    act(() => result.current.undo());
    act(() => result.current.setNote(5, 'Fast'));
    expect(result.current.record.eventKey).toBe('2027two');
  });

  it('says when a change could not be saved, and when saving works again', () => {
    const { result } = open();
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    act(() => result.current.change('1002 to 1', pick(1002)));
    expect(result.current.isSaved).toBe(false);
    expect(result.current.record.selection.alliances[0]![0]).toBe(1002);
    setItem.mockRestore();
    act(() => result.current.change('1000 to 1', pick(1000)));
    expect(result.current.isSaved).toBe(true);
    expect(open().result.current.record.selection.alliances[0]).toEqual([1002, 1000, null, null]);
  });

  it('follows changes from another tab', () => {
    const { result } = open();
    act(() => result.current.change('list', rank(1)));
    act(() => {
      localStorage.removeItem(PICK_LISTS_KEY);
      window.dispatchEvent(new StorageEvent('storage', { key: PICK_LISTS_KEY }));
    });
    expect(result.current.record.lists[0]!.teams).toEqual([]);
  });

  it('starts over if the saved data is damaged', () => {
    for (const damaged of ['{', 'null', '{"record":{"lists":[],"selection":{}}}']) {
      localStorage.setItem(PICK_LISTS_KEY, damaged);
      const { record } = open().result.current;
      expect(record.lists).toHaveLength(1);
      expect(record.selection.alliances).toHaveLength(8);
    }
  });
});

it('gives Match Strategy only the alliances with a captain and a pick', () => {
  const { result } = open();
  for (const team of [1002, 1000, 1001]) act(() => result.current.change(`${team}`, pick(team)));
  expect(loadFormedAlliances('2027test')).toEqual([{ number: 1, teams: [1002, 1000] }]);
  expect(loadFormedAlliances('2027other')).toEqual([]);
});
