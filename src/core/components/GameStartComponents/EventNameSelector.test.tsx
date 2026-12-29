import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { EventNameSelector } from './EventNameSelector';

// The real list is long, and these tests only use the custom events.
vi.mock('@/core/data/eventCatalog', () => ({ officialEvents: [] }));

function Page() {
  const [eventKey, setEventKey] = useState('');
  return <EventNameSelector currentEventKey={eventKey} onEventKeyChange={setEventKey} />;
}

const button = (name: string) => screen.findByRole('button', { name });
/** The search box in the list has the same role. */
const picker = () => document.querySelector('button[role=combobox]')!;
const selected = () => [localStorage.getItem('eventKey'), picker().textContent];

async function choose(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(picker());
  await user.click(await screen.findByRole('option', { name }));
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('customEventsList', JSON.stringify(['2027one', '2027two']));
  Element.prototype.scrollIntoView = () => undefined;
});

it('asks before it changes the event, and not when none is selected', async () => {
  const user = userEvent.setup();
  render(<Page />);
  await choose(user, '2027one');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(selected()).toEqual(['2027one', '2027one']);

  await choose(user, '2027two');
  await user.click(await button('Cancel'));
  expect(selected()).toEqual(['2027one', '2027one']);

  await choose(user, '2027two');
  await user.click(await button('Switch to 2027two'));
  expect(selected()).toEqual(['2027two', '2027two']);

  // The same one again isn't a change.
  await choose(user, '2027two');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps the event selected when it is taken off the list', async () => {
  const user = userEvent.setup();
  localStorage.setItem('eventKey', '2027one');
  render(<Page />);
  await user.click(picker());
  const option = await screen.findByRole('option', { name: '2027one' });
  await act(async () => option.querySelector('button')!.click());
  expect(screen.queryByRole('option', { name: '2027one' })).toBeNull();
  expect(selected()).toEqual(['2027one', '2027one']);
});
