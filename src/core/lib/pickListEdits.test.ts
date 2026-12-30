import type { PickList } from '@/core/lib/pickListStorage';
import { expect, it } from 'vitest';
import {
  addToList,
  deleteList,
  isNameTaken,
  moveAbove,
  moveTo,
  neighborOf,
  swapWithMain,
  takeOffList,
} from './pickListEdits';

const lists: PickList[] = [
  { id: 'main', name: 'Primary Pick List', role: null, teams: [1, 2, 3] },
  { id: 'd', name: 'Defense', role: 'defense', teams: [4, 1] },
];
const teams = [1, 2, 3, 4];

it('adds a team once, to one list only', () => {
  expect(addToList(lists, 'main', 4).map(list => list.teams)).toEqual([
    [1, 2, 3, 4],
    [4, 1],
  ]);
  expect(addToList(lists, 'main', 2)).toEqual(lists);
  expect(takeOffList(lists, 'd', 1).map(list => list.teams)).toEqual([[1, 2, 3], [4]]);
});

it('moves a team, and never loses or repeats one', () => {
  expect(moveTo(teams, 4, 0)).toEqual([4, 1, 2, 3]);
  expect(moveTo(teams, 1, 2)).toEqual([2, 3, 1, 4]);
  expect(moveTo(teams, 1, 99)).toEqual([2, 3, 4, 1]);
  expect(moveTo(teams, 2, -1)).toEqual([2, 1, 3, 4]);
  expect(moveTo(teams, 9, 0)).toEqual(teams);
});

it('puts the better team right above the other one', () => {
  expect(moveAbove(teams, 4, 2)).toEqual([1, 4, 2, 3]);
  expect(moveAbove(teams, 1, 3)).toEqual(teams);
});

it('compares with the team above first', () => {
  expect(neighborOf(teams, 3)).toBe(2);
  expect(neighborOf(teams, 1)).toBe(2);
  expect(neighborOf([1], 1)).toBeUndefined();
  expect(neighborOf(teams, 9)).toBeUndefined();
});

it('swaps a list with the main one', () => {
  const swapped = swapWithMain(lists, 'd');
  expect(swapped.map(({ name, teams: ranked }) => [name, ranked])).toEqual([
    ['Primary Pick List', [4, 1]],
    ['Defense', [1, 2, 3]],
  ]);
  expect(swapWithMain(lists, 'main')).toEqual(lists);
});

it('keeps the main list, and list names apart', () => {
  expect(deleteList(lists, 'd').map(({ id }) => id)).toEqual(['main']);
  expect(deleteList(lists, 'main')).toEqual(lists);
  expect(isNameTaken(lists, ' defense ')).toBe(true);
  expect(isNameTaken(lists, 'Defense', 'd')).toBe(false);
});
