import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fromUint8Array } from 'js-base64';
import { blockToBinary, createEncoder } from 'luby-transform';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportScoutingData, pitDB, replaceScoutingEntry } from '@/core/db/database';
import { buildCompactPacketJson } from '@/core/lib/fountainPacket';
import { createCodeStream } from '@/core/lib/fountainSolver';
import { importPitScoutingData } from '@/core/lib/pitScoutingUtils';
import { loadSchedule } from '@/core/lib/matchScheduleStorage';
import { createMatchSchedulePayload } from '@/core/lib/matchScheduleTransfer';
import { persistedOfflineDataFixture, type TestHarnessFixture } from '@/core/testing/fixtures';
import { renderFrameworkShell } from '@/core/testing/renderFrameworkShell';
import { gamificationDB } from '@/game-template/gamification/database';

// These tests click through whole pages, which takes close to the usual 5 seconds on a busy computer.
vi.setConfig({ testTimeout: 20_000 });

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

// Real saving, but a test can make it fail.
vi.mock('@/core/db/database', async importOriginal => {
  const actual = await importOriginal<typeof import('@/core/db/database')>();
  return { ...actual, replaceScoutingEntry: vi.fn(actual.replaceScoutingEntry) };
});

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

describe('receiving entries that differ from the ones on this device', () => {
  const entries = [firstEntry!, secondEntry!];
  const recordedBy = (owner: string): TestHarnessFixture => ({
    ...persistedOfflineDataFixture,
    scoutingEntries: entries.map(entry => ({
      ...entry,
      gameData: { ...entry.gameData, owner },
    })),
  });
  const owners = async () =>
    (await exportScoutingData()).entries.map(entry => entry.gameData?.owner);

  async function receiveDifferentEntries() {
    const user = userEvent.setup();
    const button = (name: string | RegExp) => screen.findByRole('button', { name });
    const sender = await renderFrameworkShell({
      fixture: recordedBy('theirs'),
      initialEntries: ['/qr-transfer'],
      online: false,
    });
    await user.click(await button('Send'));
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled());
    await user.click(await button('Start'));
    const codes = [qr.shown];
    while (codes.length < 10) {
      await user.click(await button('Next code'));
      codes.push(qr.shown);
    }
    sender.unmount();

    await renderFrameworkShell({
      fixture: recordedBy('mine'),
      initialEntries: ['/qr-transfer'],
      online: false,
    });
    await user.click(await button('Scan'));
    // The save waits for the user, so this doesn't wait for the last code to finish.
    for (const rawValue of codes) act(() => void qr.onScan!([{ rawValue }]));
    await screen.findByText('Duplicate Entries Detected');
    expect(screen.queryByText('Received')).not.toBeInTheDocument();
    expect(await owners()).toEqual(['mine', 'mine']);
    return { user, button };
  }

  it('says Received only after they are replaced', async () => {
    const { user, button } = await receiveDifferentEntries();
    await user.click(await button('Replace All'));
    expect(await screen.findByText('Received')).toBeInTheDocument();
    expect(await owners()).toEqual(['theirs', 'theirs']);
  });

  it('keeps earlier choices when the rest are settled together', async () => {
    const { user, button } = await receiveDifferentEntries();
    await user.click(await button('Review Each'));
    await user.click(await button(/Replace - Use Incoming/));
    expect(screen.queryByText('Received')).not.toBeInTheDocument();
    await user.click(await button(/Skip All Remaining/));
    expect(await screen.findByText('Received')).toBeInTheDocument();
    expect((await owners()).sort()).toEqual(['mine', 'theirs']);
  });

  it('says so when a replacement cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { user, button } = await receiveDifferentEntries();
    vi.mocked(replaceScoutingEntry).mockRejectedValueOnce(new Error('disk full'));
    await user.click(await button('Replace All'));
    expect(await screen.findByText(/couldn't be saved/)).toBeInTheDocument();
    expect(screen.queryByText('Received')).not.toBeInTheDocument();
  });
});

/** Scans data on a device that already has the fixture's records. */
async function scanOnto(
  fixture: TestHarnessFixture,
  dataType: string,
  data: unknown,
  /** The button to choose when it asks about switching events. */
  answer?: string
) {
  const encoder = createEncoder(new TextEncoder().encode(JSON.stringify(data)), 520);
  const nextBlock = createCodeStream(encoder);
  const shell = await renderFrameworkShell({
    fixture,
    initialEntries: ['/qr-transfer'],
    online: false,
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Scan' }));
  for (let packetId = 0; packetId < encoder.k; packetId += 1) {
    const rawValue = buildCompactPacketJson({
      type: `${dataType}_fountain_packet`,
      sessionId: 'test',
      packetId,
      data: fromUint8Array(blockToBinary(nextBlock())),
    });
    // Not awaited, because the last one may wait for an answer.
    await act(async () => void qr.onScan!([{ rawValue }]));
  }
  if (answer) await userEvent.click(await screen.findByRole('button', { name: answer }));
  if (answer === 'Cancel') {
    // Back at the start, so that the camera doesn't read the same codes again.
    expect(await screen.findByRole('button', { name: 'Scan' })).toBeInTheDocument();
  } else expect(await screen.findByText('Received')).toBeInTheDocument();
  shell.unmount();
}

describe('receiving a match schedule', () => {
  const matches = [{ matchNum: 1, redAlliance: ['1', '2', '3'], blueAlliance: ['4', '5', '6'] }];

  it('keeps its event, and asks before switching to it', async () => {
    const payload = createMatchSchedulePayload(matches, '2027txho');
    const fixture = { localStorage: { eventKey: '2027txda' } };
    await scanOnto(fixture, 'match', payload, 'Cancel');
    expect(localStorage.getItem('eventKey')).toBe('2027txda');
    expect(loadSchedule('2027txho')).toEqual([]);

    await scanOnto(fixture, 'match', payload, 'Switch to 2027txho');
    expect(localStorage.getItem('eventKey')).toBe('2027txho');
    expect(loadSchedule('2027txho')).toEqual(matches);
  });

  it('from an earlier version belongs to the event selected here', async () => {
    await scanOnto({ localStorage: { eventKey: '2027txda' } }, 'match', { matches });
    expect(localStorage.getItem('eventKey')).toBe('2027txda');
    expect(loadSchedule('2027txda')).toEqual(matches);
  });
});

describe('receiving pit reports for a team this device already scouted', () => {
  const [report] = persistedOfflineDataFixture.pitScoutingEntries ?? [];
  /** What the other device sends. Photos are never sent by QR code. */
  const sent = { ...report!, notes: 'mine', timestamp: 2_000 };
  const mine = { ...sent, robotPhoto: 'data:image/png;base64,photo', weight: 110 };
  const reports = () => pitDB.pitScoutingData.toArray();

  it('updates the same report without losing its photo', async () => {
    await scanOnto({ pitScoutingEntries: [mine] }, 'pit-scouting', {
      entries: [{ ...sent, notes: 'edited', timestamp: 3_000 }],
    });
    expect(await reports()).toEqual([{ ...mine, notes: 'edited', timestamp: 3_000 }]);
  });

  it("combines another scout's report instead of adding a second one", async () => {
    await scanOnto({ pitScoutingEntries: [mine] }, 'pit-scouting', {
      entries: [{ ...sent, id: 'their-id', notes: 'theirs', timestamp: 3_000 }],
    });
    const combined = [{ ...mine, notes: 'theirs', timestamp: 3_000 }];
    expect(await reports()).toEqual(combined);

    // Scanning or uploading it again changes nothing.
    await importPitScoutingData({
      entries: [{ ...sent, id: 'another-id', notes: 'theirs', timestamp: 3_000 }],
      lastUpdated: 0,
    });
    expect(await reports()).toEqual(combined);
  });

  it('combines two reports that an earlier version saved for one team', async () => {
    await scanOnto(
      { pitScoutingEntries: [mine, { ...sent, id: 'second', notes: 'second', timestamp: 2_500 }] },
      'pit-scouting',
      { entries: [{ ...sent, id: 'their-id', notes: 'theirs', timestamp: 3_000 }] }
    );
    expect(await reports()).toEqual([{ ...mine, id: 'second', notes: 'theirs', timestamp: 3_000 }]);
  });

  it('never replaces a newer report with an older one', async () => {
    await scanOnto({ pitScoutingEntries: [mine] }, 'pit-scouting', {
      entries: [
        { ...sent, id: 'their-id', notes: 'old', programmingLanguage: 'Java', timestamp: 1_000 },
      ],
    });
    expect(await reports()).toEqual([{ ...mine, programmingLanguage: 'Java' }]);
  });
});

describe('receiving an older copy of a scout profile', () => {
  const [scout] = persistedOfflineDataFixture.scouts ?? [];
  const [prediction] = persistedOfflineDataFixture.predictions ?? [];
  const [achievement] = persistedOfflineDataFixture.achievements ?? [];
  const mine = {
    ...scout!,
    stakes: 90,
    totalPredictions: 9,
    lastUpdated: scout!.lastUpdated + 1_000,
  };
  const old = { ...scout!, stakes: 10, totalPredictions: 1 };
  const device: TestHarnessFixture = {
    scouts: [mine],
    predictions: [
      { ...prediction!, timestamp: prediction!.timestamp + 1_000, predictedWinner: 'blue' },
    ],
    achievements: [achievement!],
  };
  const oldProfile = {
    scouts: [old, { ...old, name: 'New Scout' }],
    predictions: [
      { ...prediction!, id: 'old-copy' },
      { ...prediction!, id: 'missing', matchNumber: 7 },
    ],
    achievements: [{ ...achievement!, achievementId: 'another' }],
  };

  it.each([
    ['scout', oldProfile],
    ['combined', { entries: [], scoutProfiles: oldProfile }],
  ])('keeps newer totals and adds what is missing (%s)', async (dataType, data) => {
    await scanOnto(device, dataType, data);

    expect(await gamificationDB.scouts.get(mine.name)).toMatchObject({
      stakes: 90,
      totalPredictions: 9,
    });
    expect(await gamificationDB.scouts.get('New Scout')).toMatchObject({ stakes: 10 });
    const predictions = await gamificationDB.predictions.toArray();
    expect(predictions.map(item => [item.matchNumber, item.predictedWinner]).sort()).toEqual([
      [1, 'blue'],
      [7, 'red'],
    ]);
    const achievements = await gamificationDB.scoutAchievements.toArray();
    expect(achievements.map(item => item.achievementId).sort()).toEqual([
      'another',
      'first-prediction',
    ]);
  });
});
