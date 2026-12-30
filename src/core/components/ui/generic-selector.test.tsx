import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GenericSelector } from './generic-selector';

const events = (count: number) =>
  Array.from({ length: count }, (_, index) => `2027e${String(index + 1).padStart(2, '0')}`);

const setUp = (count: number, disabled = false) => {
  const onValueChange = vi.fn();
  render(
    <GenericSelector
      label="Event to delete"
      value=""
      onValueChange={onValueChange}
      availableOptions={events(count)}
      placeholder="Select an event"
      disabled={disabled}
    />
  );
  return onValueChange;
};

it('opens more than 10 options in a sheet, and closes it after a choice', async () => {
  const onValueChange = setUp(11);
  fireEvent.click(screen.getByRole('button', { name: 'Select an event' }));
  const sheet = await screen.findByRole('dialog', { name: 'Event to delete' });
  fireEvent.click(within(sheet).getByRole('button', { name: '2027e11' }));
  expect(onValueChange).toHaveBeenCalledWith('2027e11');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('opens up to 10 options as a dropdown', async () => {
  // jsdom can't scroll.
  Element.prototype.scrollIntoView = vi.fn();
  setUp(10);
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
  expect(await screen.findAllByRole('option')).toHaveLength(10);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('stays closed while disabled', () => {
  setUp(11, true);
  fireEvent.click(screen.getByRole('button', { name: 'Select an event' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});
