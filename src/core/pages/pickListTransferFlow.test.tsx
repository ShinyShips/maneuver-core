import { loadPickLists } from '@/core/lib/pickListStorage';
import { renderFrameworkShell } from '@/core/testing/renderFrameworkShell';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// These tests click through whole pages, which takes close to the usual 5 seconds on a busy computer.
vi.setConfig({ testTimeout: 30_000 });

const EVENT = '2027test';

// The camera and the drawn QR image are replaced. Everything between them is the real code.
const qr = vi.hoisted(() => ({
  shown: '',
  onScan: null as null | ((codes: { rawValue: string }[]) => Promise<void>),
}));
vi.mock('@yudiel/react-qr-scanner', () => ({
  Scanner: ({ onScan }: { onScan: typeof qr.onScan }) => {
    qr.onScan = onScan;
    return <div data-testid="camera" />;
  },
}));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => {
    qr.shown = value;
    return <div data-testid="qr-code" />;
  },
}));
const downloads = vi.hoisted(() => ({ files: [] as { name: string; text: string }[] }));
vi.mock('@/core/lib/downloadUtils', async importOriginal => ({
  ...(await importOriginal<object>()),
  downloadTextFile: (name: string, text: string) => downloads.files.push({ name, text }),
}));

// jsdom's abort signal isn't accepted by Node's Request, which the router builds on navigation.
const NodeRequest = globalThis.Request;
class RouterRequest extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, { ...init, signal: undefined });
  }
}

const list = (id: string, name: string, role: string | null, teams: number[]) => ({
  id,
  name,
  role,
  teams,
});
const lists = () => loadPickLists().record.lists.map(({ name, teams }) => [name, teams]);
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const open = (path: string, localStorage: Record<string, string> = {}) =>
  renderFrameworkShell({ fixture: { localStorage }, initialEntries: [path], online: false });

/** The parts that are left out are empty. */
const savedLists = (record: object) => ({
  eventKey: EVENT,
  myTeamNumber: '1',
  pickLists: JSON.stringify({ record: { eventKey: EVENT, ...record }, history: [] }),
});

/** The sending device, up to choosing how to share its lists. */
async function openSender() {
  const user = userEvent.setup();
  const sender = await open(
    '/pick-list',
    savedLists({
      lists: [
        list('main', 'Primary Pick List', null, [1000, 2001]),
        list('d', 'Defense', 'defense', [3006]),
      ],
      notes: { 3006: 'Great defense, tippy' },
    })
  );
  await user.click(await screen.findByRole('tab', { name: 'Pick Lists' }));
  await user.click(await button('List options'));
  return { user, sender };
}

beforeEach(() => {
  vi.stubGlobal('Request', RouterRequest);
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
  downloads.files.length = 0;
});
afterEach(() => vi.unstubAllGlobals());

it('opens its own QR code, and arrives on another device that chose nothing', async () => {
  const { user, sender } = await openSender();
  await user.click(await button('Share by QR'));
  expect(await screen.findByTestId('qr-code')).toBeInTheDocument();
  expect(screen.getByText(/Share every list, note and Do not pick mark/)).toBeInTheDocument();
  await user.click(await button('Pause'));
  const codes = [qr.shown];
  while (codes.length < 10) {
    await user.click(await button('Next code'));
    codes.push(qr.shown);
  }
  sender.unmount();

  // It has another event selected.
  const receiver = await open('/qr-transfer', { eventKey: '2027other', myTeamNumber: '2' });
  expect(lists()).toEqual([['Primary Pick List', []]]);
  await user.click(await button('Scan'));
  await screen.findByTestId('camera');
  for (const rawValue of codes) {
    if (!screen.queryByTestId('camera')) break;
    // Not awaited, because the last one waits for an answer.
    await act(async () => void qr.onScan!([{ rawValue }]));
    if (screen.queryByRole('dialog')) break;
  }
  // It asks before it changes the event, and saves nothing until then.
  const dialog = within(await screen.findByRole('dialog', { name: 'Switch Event?' }));
  expect(dialog.getByText('2027other')).toBeInTheDocument();
  expect(screen.queryByText('Received')).toBeNull();
  expect(lists()).toEqual([['Primary Pick List', []]]);
  await user.click(dialog.getByRole('button', { name: `Switch to ${EVENT}` }));

  // It ends like every other scan.
  expect(await screen.findByText('Pick lists received!')).toBeInTheDocument();
  expect(screen.getByText('2 lists, 1 note')).toBeInTheDocument();
  expect(await button('Scan Another')).toBeInTheDocument();
  await user.click(await button('Done'));
  expect(receiver.router.state.location.pathname).toBe('/qr-transfer');

  // They show on Pick Lists without choosing the event first.
  await act(() => receiver.router.navigate('/pick-list?tab=lists'));
  expect(await button('Move team 1000, 1st of 2')).toBeInTheDocument();
  expect(await button(/^Defense/)).toBeInTheDocument();
  expect(lists()).toEqual([
    ['Primary Pick List', [1000, 2001]],
    ['Defense', [3006]],
  ]);
  receiver.unmount();
});

it('goes through a file, is only ever added, and can be undone', async () => {
  const { user, sender } = await openSender();
  await user.click(await button('Share as file'));
  await user.click(await button('Download Pick Lists as JSON'));
  await waitFor(() => expect(downloads.files).toHaveLength(1));
  expect(await button('Pick Lists Have No CSV')).toBeDisabled();
  const { name, text } = downloads.files[0]!;
  expect(name).toMatch(/^ManeuverPickLists-2027test-/);
  sender.unmount();

  const receiver = await open(
    '/json-transfer',
    savedLists({ lists: [list('main', 'Primary Pick List', null, [7])] })
  );
  await user.click(await button('Upload JSON Data'));
  const input = document.querySelector<HTMLInputElement>('#jsonFileInput')!;
  await user.upload(input, new File([text], 'lists.json', { type: 'application/json' }));
  expect(await button(/Selected: lists.json \(Pick Lists\)/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Replace|Overwrite|Append/ })).toBeNull();

  // Turning down the switch saves nothing and keeps the file.
  localStorage.setItem('eventKey', '2027other');
  await user.click(await button('Add Pick Lists'));
  await screen.findByRole('dialog', { name: 'Switch Event?' });
  await user.click(await button('Cancel'));
  expect(lists()).toEqual([['Primary Pick List', [7]]]);
  expect(localStorage.getItem('eventKey')).toBe('2027other');
  await user.click(await button('Add Pick Lists'));
  await user.click(await button(`Switch to ${EVENT}`));
  await waitFor(() =>
    expect(lists()).toEqual([
      ['Primary Pick List', [7]],
      ['Primary Pick List (received)', [1000, 2001]],
      ['Defense', [3006]],
    ])
  );

  // It stays there, ready for another file.
  expect(await button('Select JSON Data File')).toBeInTheDocument();
  await act(() => receiver.router.navigate('/pick-list?tab=lists'));
  await user.click(await button(/^Undo\s*received lists/));
  expect(lists()).toEqual([['Primary Pick List', [7]]]);
  expect(loadPickLists().record.notes).toEqual({});
});

it('swaps a received list with the primary one', async () => {
  const { user } = await openSender();
  await user.keyboard('{Escape}');
  await user.click(await button(/^Defense/));
  await user.click(await button('List options'));
  const options = within(await screen.findByRole('dialog', { name: 'Defense' }));
  await user.click(options.getByRole('button', { name: 'Swap with Primary Pick List' }));
  expect(lists()).toEqual([
    ['Primary Pick List', [3006]],
    ['Defense', [1000, 2001]],
  ]);
});
