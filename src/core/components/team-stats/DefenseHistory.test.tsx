import { saveScoutingEntries } from '@/core/db/database';
import type { DefenseResult } from '@/core/lib/defense';
import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { DefenseHistory } from './DefenseHistory';

const match = (eventKey: string, teamNumber: number, team: number, result: DefenseResult) => ({
  id: `${eventKey}::qm1::${teamNumber}::red`,
  scoutName: 'Casey',
  teamNumber,
  matchNumber: 1,
  matchKey: 'qm1',
  eventKey,
  allianceColor: 'red' as const,
  timestamp: 1,
  gameData: { auto: {}, teleop: { defense: [{ team, result }] }, endgame: {} },
});
const list = async (name: string) =>
  within(await screen.findByRole('region', { name }))
    .getAllByRole('listitem')
    .map(({ textContent }) => textContent);

it('shows both directions, for one event or all of them, and nothing for other teams', async () => {
  await saveScoutingEntries([
    match('2027aaa', 3006, 3011, 'very'),
    match('2027bbb', 3006, 3011, 'not'),
    match('2027aaa', 4002, 3006, 'somewhat'),
  ]);
  const { rerender } = render(<DefenseHistory teamNumber={3006} />);
  expect(await list('Defended')).toEqual(['30112 times (1 very, 1 not effective)']);
  expect(await list('Defended by')).toEqual(['4002once, somewhat effective']);

  rerender(<DefenseHistory teamNumber={3006} eventKeys={['2027bbb']} />);
  expect(await list('Defended')).toEqual(['3011once, not effective']);
  expect(screen.getByText('None recorded')).toBeTruthy();

  rerender(<DefenseHistory teamNumber={254} />);
  expect(screen.queryByText(/^Defense/)).toBeNull();
});
