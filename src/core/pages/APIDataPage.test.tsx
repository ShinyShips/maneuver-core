import type { TBADataType } from '@/core/components/tba/EventConfiguration';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import APIDataPage from './APIDataPage';

// The real list is long, and these tests don't choose from it.
vi.mock('@/core/data/eventCatalog', () => ({ officialEvents: [] }));
// The real one is a menu that opens only with a pointer.
vi.mock('@/core/components/tba/EventConfiguration', async load => ({
  ...(await load<object>()),
  DataTypeSelector: ({ setDataType }: { setDataType: (type: TBADataType) => void }) => (
    <input aria-label="type" onChange={event => setDataType(event.target.value as TBADataType)} />
  ),
}));

const request = vi.fn(() => Promise.reject(new Error('No internet')));
const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

beforeEach(() => {
  localStorage.clear();
  request.mockClear();
  vi.stubGlobal('fetch', request);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

it.each([
  ['match-data', 'Load Match Data'],
  ['match-results', 'Load Match Results'],
  ['match-validation-data', 'Load Match Validation Data'],
  ['event-teams', 'Load Event Teams'],
  ['pit-data', 'Load Pit Data'],
])('asks before loading %s if another tab changed the event', async (type, button) => {
  localStorage.setItem('eventKey', '2027one');
  render(<APIDataPage />);
  fireEvent.change(screen.getByLabelText('type'), { target: { value: type } });
  localStorage.setItem('eventKey', '2027two');

  await press(button);
  await press('Cancel');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(request).not.toHaveBeenCalled();
  expect(localStorage.getItem('eventKey')).toBe('2027two');
  expect(localStorage.getItem('current_event')).toBeNull();

  await press(button);
  await press('Switch to 2027one');
  await waitFor(() => expect(request).toHaveBeenCalled());
  expect(localStorage.getItem('eventKey')).toBe('2027one');
});
