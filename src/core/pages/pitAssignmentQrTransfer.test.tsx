import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PitAssignment } from '@/core/lib/pitAssignmentTypes';
import { loadPitAssignmentsForEvent } from '@/core/lib/pitAssignmentTransfer';
import { renderFrameworkShell } from '@/core/testing/renderFrameworkShell';

const EVENT = '2025test';

type ScanHandler = (results: { rawValue: string }[]) => Promise<void>;

// The camera and the drawn QR image are replaced. Everything between them is the real code.
const qr = vi.hoisted(() => ({ shown: '', onScan: undefined as unknown }));

vi.mock('@yudiel/react-qr-scanner', () => ({
  Scanner: ({ onScan }: { onScan: unknown }) => {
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

const assign = (teamNumber: number, scoutName: string): PitAssignment => ({
  id: `${EVENT}-${teamNumber}`,
  eventKey: EVENT,
  teamNumber,
  scoutName,
  assignedAt: 1_735_739_100_000,
  completed: false,
});

const LEAD_ASSIGNMENTS = [assign(254, 'Alex'), assign(1678, 'Alex'), assign(3314, 'Sam')];

const teamsFor = () => loadPitAssignmentsForEvent(EVENT).map(item => item.teamNumber);

// jsdom's abort signal isn't accepted by Node's Request, which the router builds on navigation.
const NodeRequest = globalThis.Request;
class RouterRequest extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, { ...init, signal: undefined });
  }
}

/** Shows the lead's code and records every packet in one full cycle. */
async function captureLeadCodes(): Promise<string[]> {
  const user = userEvent.setup();
  const lead = await renderFrameworkShell({
    fixture: {
      localStorage: {
        currentScout: 'Lead',
        scoutsList: JSON.stringify(['Alex', 'Sam']),
        [`tba_event_teams_${EVENT}`]: JSON.stringify({ teamNumbers: [254, 1678, 3314] }),
        [`pit_assignments_${EVENT}`]: JSON.stringify(LEAD_ASSIGNMENTS),
      },
    },
    initialEntries: ['/pit-assignments'],
    online: false,
  });

  await user.click(await screen.findByRole('button', { name: 'Share by QR' }));
  expect(await screen.findByTestId('qr-code')).toBeInTheDocument();
  expect(screen.getByText(`Share the pit assignments for ${EVENT}`)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Pause' }));

  // More than this small transfer needs. The receiver stops as soon as it has enough.
  const codes = [qr.shown];
  while (codes.length < 10) {
    await user.click(screen.getByRole('button', { name: 'Next code' }));
    codes.push(qr.shown);
  }
  lead.unmount();
  return codes;
}

/** Opens the scanner on a scout's device and scans the lead's codes. */
async function receive(codes: string[], localStorageState: Record<string, string>) {
  const user = userEvent.setup();
  const scout = await renderFrameworkShell({
    fixture: { localStorage: localStorageState },
    initialEntries: ['/qr-transfer'],
    online: false,
  });
  // The scout doesn't choose a data type. The codes say what they are.
  await user.click(await screen.findByRole('button', { name: 'Scan' }));
  await screen.findByTestId('camera');

  for (const rawValue of codes) {
    if (!screen.queryByTestId('camera')) break;
    await act(() => (qr.onScan as ScanHandler)([{ rawValue }]));
  }
  expect(screen.queryByTestId('camera')).not.toBeInTheDocument();
  return { ...scout, user };
}

const existing = {
  currentScout: 'Alex',
  [`pit_assignments_${EVENT}`]: JSON.stringify([assign(111, 'Alex'), assign(254, 'Sam')]),
};

describe('sharing pit assignments by QR code', () => {
  let codes: string[] = [];

  beforeEach(async () => {
    vi.stubGlobal('Request', RouterRequest);
    // jsdom has no scrolling, which the scout list uses.
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    // The lead's codes are the same for every test, so they are only captured once.
    if (codes.length === 0) codes = await captureLeadCodes();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends from the lead and shows the scout their teams on Pit Scouting, offline', async () => {
    const { router, user } = await receive(codes, { currentScout: 'Alex' });

    await waitFor(() => expect(router.state.location.pathname).toBe('/pit-scouting'));
    expect(teamsFor()).toEqual([254, 1678, 3314]);

    await user.click(await screen.findByRole('button', { name: /assigned/i }));
    const sheet = await screen.findByRole('dialog', { name: 'My Pit Assignments' });
    expect(within(sheet).getByText('Team 254')).toBeInTheDocument();
    expect(within(sheet).getByText('Team 1678')).toBeInTheDocument();
    expect(within(sheet).queryByText('Team 3314')).not.toBeInTheDocument();
  });

  it('asks before it changes the event', async () => {
    const user = userEvent.setup();
    await renderFrameworkShell({
      fixture: { localStorage: { currentScout: 'Alex', eventKey: '2027other' } },
      initialEntries: ['/qr-transfer'],
      online: false,
    });
    await user.click(await screen.findByRole('button', { name: 'Scan' }));
    await screen.findByTestId('camera');
    for (const rawValue of codes) {
      if (screen.queryByRole('dialog')) break;
      // Not awaited, because the last one waits for an answer.
      await act(async () => void (qr.onScan as ScanHandler)([{ rawValue }]));
    }
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Scan' })).toBeInTheDocument();
    expect(teamsFor()).toEqual([]);
    expect(localStorage.getItem('eventKey')).toBe('2027other');
  });

  it.each([
    ['Replace', [254, 1678, 3314], 'Alex', '/pit-scouting'],
    ['Merge', [111, 254, 1678, 3314], 'Alex', '/pit-scouting'],
    ['Cancel', [111, 254], 'Sam', '/qr-transfer'],
  ])('asks about existing assignments and applies %s', async (choice, teams, scoutFor254, path) => {
    const { router, user } = await receive(codes, existing);

    const dialog = await screen.findByRole('alertdialog', {
      name: 'Pit Assignments Already Exist',
    });
    expect(teamsFor()).toEqual([111, 254]);
    await user.click(within(dialog).getByRole('button', { name: choice }));

    await waitFor(() => expect(router.state.location.pathname).toBe(path));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(teamsFor()).toEqual(teams);
    expect(loadPitAssignmentsForEvent(EVENT).find(item => item.teamNumber === 254)?.scoutName).toBe(
      scoutFor254
    );
  });

  it('keeps the scanned data while the scout chooses who they are', async () => {
    const { router, user } = await receive(codes, {
      [`pit_assignments_${EVENT}`]: JSON.stringify([assign(111, 'Sam')]),
    });

    const dialog = await screen.findByRole('alertdialog', { name: 'Who is scouting?' });
    await user.keyboard('{Escape}');
    expect(dialog).toBeInTheDocument();
    expect(teamsFor()).toEqual([111]);

    // Names from the lead's list are offered even though this device has no scouts yet.
    await user.click(within(dialog).getByText('Sam'));
    await user.click(await screen.findByRole('button', { name: 'Merge' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/pit-scouting'));
    expect(localStorage.getItem('currentScout')).toBe('Sam');
    expect(teamsFor()).toEqual([111, 254, 1678, 3314]);
  });
});
