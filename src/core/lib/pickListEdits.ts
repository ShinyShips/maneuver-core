import { isMainList, type PickList, type PickListRecord } from '@/core/lib/pickListStorage';

type Lists = PickListRecord['lists'];

const editList = (lists: Lists, id: string, edit: (teams: number[]) => number[]): Lists =>
  lists.map(list => (list.id === id ? { ...list, teams: edit(list.teams) } : list));

/** Adds a team below the others. A team is never on a list twice. */
export const addToList = (lists: Lists, id: string, team: number): Lists =>
  editList(lists, id, teams => (teams.includes(team) ? teams : [...teams, team]));

export const takeOffList = (lists: Lists, id: string, team: number): Lists =>
  editList(lists, id, teams => teams.filter(other => other !== team));

/** Moves a team to a place on its list, from 0. Places past either end mean the end. */
export const moveTo = (teams: number[], team: number, place: number): number[] => {
  if (!teams.includes(team)) return teams;
  const others = teams.filter(other => other !== team);
  const index = Math.max(0, Math.min(place, others.length));
  return [...others.slice(0, index), team, ...others.slice(index)];
};

/** Puts the better team right above the other one. If it was above already, nothing moves. */
export const moveAbove = (teams: number[], better: number, other: number): number[] =>
  teams.indexOf(better) < teams.indexOf(other)
    ? teams
    : moveTo(teams, better, teams.indexOf(other));

/** The team to compare with first: the one above, or the one below for the best team. */
export const neighborOf = (teams: number[], team: number): number | undefined => {
  const index = teams.indexOf(team);
  return index < 0 ? undefined : teams[index === 0 ? 1 : index - 1];
};

export const reorderList = (lists: Lists, id: string, teams: number[]): Lists =>
  editList(lists, id, () => teams);

/** Trades places with the main list, such as when a better one was received. */
export function swapWithMain(lists: Lists, id: string): Lists {
  const main = lists.find(isMainList);
  const other = lists.find(list => list.id === id);
  if (!main || !other) return lists;
  return lists.map(list => {
    if (list === main) return { ...list, teams: other.teams };
    return list === other ? { ...list, teams: main.teams } : list;
  });
}

/** Two lists with one name couldn't be told apart. */
export const isNameTaken = (lists: Lists, name: string, exceptId?: string): boolean =>
  lists.some(list => list.id !== exceptId && list.name.toLowerCase() === name.trim().toLowerCase());

export const createList = (name: string, role: string | null): PickList => ({
  id: `list-${Date.now()}`,
  name: name.trim(),
  role,
  teams: [],
});

/** The main list can be emptied, but it's always there. */
export const deleteList = (lists: Lists, id: string): Lists =>
  lists.filter(list => list.id !== id || isMainList(list));
