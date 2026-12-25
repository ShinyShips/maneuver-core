import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { exportScoutingData } from '@/core/db/database';
import { persistedOfflineDataFixture, type TestHarnessFixture } from '@/core/testing/fixtures';
import { renderFrameworkShell } from '@/core/testing/renderFrameworkShell';

const qr = vi.hoisted(() => ({
  shown: '',
  onScan: null as null | ((codes: { rawValue: string }[]) => Promise<void>),
}));

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => {
    qr.shown = value;
    return null;
  },
}));
vi.mock('@yudiel/react-qr-scanner', () => ({
  Scanner: ({ onScan }: { onScan: typeof qr.onScan }) => {
    qr.onScan = onScan;
    return null;
  },
}));

const [firstEntry, secondEntry] = persistedOfflineDataFixture.scoutingEntries ?? [];
const twoTeamsFixture: TestHarnessFixture = {
  ...persistedOfflineDataFixture,
  scoutingEntries: [firstEntry!, { ...secondEntry!, teamNumber: 9999 }],
};

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

it('sends only what the filters show, and receives it without choosing a data type', async () => {
  const user = userEvent.setup();
  const button = (name: string | RegExp) => screen.findByRole('button', { name });
  const sender = await renderFrameworkShell({
    fixture: twoTeamsFixture,
    initialEntries: ['/qr-transfer'],
    online: false,
  });
  await user.click(await button('Send'));

  // There is no separate step to apply the filter.
  await user.click(await button(/Sending all 2 scouting entries/));
  await user.click(screen.getByRole('checkbox', { name: /Include all teams/ }));
  await user.click(screen.getByRole('checkbox', { name: '9999' }));
  await button(/Sending 1 of 2 scouting entries/);
  expect(screen.queryByRole('button', { name: 'Apply Filters' })).not.toBeInTheDocument();

  await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled());
  await user.click(await button('Start'));
  const codes = [qr.shown];
  while (codes.length < 10) {
    await user.click(await button('Next code'));
    codes.push(qr.shown);
  }
  sender.unmount();

  await renderFrameworkShell({ initialEntries: ['/qr-transfer'], online: false });
  expect((await exportScoutingData()).entries).toHaveLength(0);
  await user.click(await button('Scan'));
  for (const rawValue of codes) await act(() => qr.onScan!([{ rawValue }]));

  expect(await screen.findByText('Received')).toBeInTheDocument();
  expect(screen.getByText('1 scouting entries')).toBeInTheDocument();
  expect((await exportScoutingData()).entries.map(entry => entry.teamNumber)).toEqual([9999]);

  await user.click(await button('Done'));
  expect(await screen.findByRole('heading', { name: 'QR Data Transfer' })).toBeInTheDocument();
});

it('says when there is nothing to send', async () => {
  const user = userEvent.setup();
  await renderFrameworkShell({ initialEntries: ['/qr-transfer'], online: false });
  await user.click(await screen.findByRole('button', { name: 'Send' }));
  expect(await screen.findByText(/No scouting data found/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
});
