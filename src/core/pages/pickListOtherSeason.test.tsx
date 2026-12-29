import { SidebarProvider } from '@/core/components/ui/sidebar';
import { saveScoutingEntries } from '@/core/db/database';
import { loadPickLists } from '@/core/lib/pickListStorage';
import { configureStrategySnapshotBuilder } from '@/core/lib/strategySnapshotCache';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import PickListPage from './PickListPage';

vi.setConfig({ testTimeout: 20_000 });

// A season that shares nothing with the template: other stats, other roles, and a filter.
vi.mock('@/game-template/strategy-config', () => ({
  strategyConfig: {
    columns: [
      { key: 'balls.cycle', label: 'Cycle', category: 'balls', numeric: true, lowerIsBetter: true },
      { key: 'bridgeRate', label: 'Bridge', category: 'end', numeric: true, percentage: true },
    ],
  },
}));
vi.mock('@/game-template/pick-list-config', async importOriginal => ({
  ...(await importOriginal<object>()),
  pickListConfig: {
    stats: ['balls.cycle', 'bridgeRate'],
    roles: [{ key: 'bridge', label: 'Bridge', first: 'bridgeRate' }],
  },
  filterOptions: [
    {
      id: 'quick',
      label: 'Quick cycles',
      predicate: (team: unknown) => (team as { balls: { cycle: number } }).balls.cycle < 10,
    },
  ],
}));

const EVENT = '2031test';
/** Seconds for a cycle, and how often it gets on the bridge. */
const STATS: Record<number, [number, number]> = { 11: [14, 90], 12: [6, 20], 13: [9, 55] };

it('needs no change to the screens for a season with other stats', async () => {
  localStorage.setItem('eventKey', EVENT);
  localStorage.setItem('myTeamNumber', '99');
  configureStrategySnapshotBuilder(([entry]) => {
    const [cycle, bridgeRate] = STATS[entry!.teamNumber]!;
    return { matchCount: 1, balls: { cycle }, bridgeRate } as never;
  });
  await saveScoutingEntries(
    Object.keys(STATS).map(team => ({
      id: team,
      scoutName: 'Sam',
      teamNumber: Number(team),
      matchNumber: 1,
      matchKey: 'qm1',
      allianceColor: 'red',
      eventKey: EVENT,
      timestamp: 1,
      gameData: {},
    }))
  );
  render(
    <MemoryRouter>
      <SidebarProvider>
        <PickListPage />
      </SidebarProvider>
    </MemoryRouter>
  );
  await screen.findByRole('button', { name: 'Team 12' });
  const order = () =>
    screen
      .getAllByRole('button', { name: /^Team \d+$/ })
      .map(button => Number(button.getAttribute('aria-label')!.slice(5)));
  const press = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));

  // The fastest cycle comes first.
  expect(order()).toEqual([12, 13, 11]);
  press(/^Sort/);
  press('Bridge');
  expect(order()).toEqual([11, 13, 12]);

  // The season's role can be given to a list.
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Pick Lists' }), { button: 0 });
  press('New list');
  press('Bridge');
  press('Create List');
  expect(loadPickLists(EVENT).record.lists[1]).toMatchObject({ name: 'Bridge', role: 'bridge' });

  // During selection, that need puts the best at it first.
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Alliances' }), { button: 0 });
  press(/^Need/);
  expect(screen.getByRole('button', { name: 'Lowest Cycle' })).toBeTruthy();
  press('Best Bridge');
  expect(order()).toEqual([11, 13, 12]);
});
