import type { TeamStats } from '@/core/types/team-stats';
import {
  filterGroupSelectionModes,
  filterOptions,
  type PickListFilterOption,
} from '@/game-template/pick-list-config';

export const groupOf = (filter: PickListFilterOption): string => filter.group ?? 'Other';

const find = (id: string) => filterOptions.find(option => option.id === id);

/** Turning on a filter turns off the others in a group that only allows one. */
export function toggleFilter(active: string[], id: string): string[] {
  if (active.includes(id)) return active.filter(other => other !== id);
  const filter = find(id);
  if (!filter) return active;
  const isSingle = filterGroupSelectionModes[groupOf(filter)] === 'single';
  const isReplaced = (other: string) => {
    const option = find(other);
    return isSingle && option !== undefined && groupOf(option) === groupOf(filter);
  };
  return [...active.filter(other => !isReplaced(other)), id];
}

/** A team nobody has scouted passes no filter. */
export const passesFilters = (stats: TeamStats | undefined, active: string[]): boolean =>
  active.every(id => {
    const filter = find(id);
    return !filter || (stats !== undefined && filter.predicate(stats));
  });
