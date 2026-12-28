import type { Alliance } from '@/core/lib/matchLineup';

/** Blue first, as on Match Strategy. */
export const ALLIANCES: readonly Alliance[] = ['blue', 'red'];

export const ALLIANCE_STYLES: Record<
  Alliance,
  { name: string; text: string; badge: string; selected: string }
> = {
  blue: {
    name: 'Blue',
    text: 'text-blue-600 dark:text-blue-400',
    badge: 'bg-blue-600 text-white dark:bg-blue-400 dark:text-black',
    selected:
      'border-blue-400 bg-blue-700 text-white hover:bg-blue-700 hover:text-white dark:border-blue-400 dark:bg-blue-700 dark:hover:bg-blue-700',
  },
  red: {
    name: 'Red',
    text: 'text-red-600 dark:text-red-400',
    badge: 'bg-red-600 text-white dark:bg-red-400 dark:text-black',
    selected:
      'border-red-400 bg-red-700 text-white hover:bg-red-700 hover:text-white dark:border-red-400 dark:bg-red-700 dark:hover:bg-red-700',
  },
};
