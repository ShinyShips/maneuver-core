import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBenchmarkDataset } from '@/core/lib/qrBenchmark';
import { UniversalFountainGenerator } from './UniversalFountainGenerator';
import { UniversalFountainScanner, type UniversalFountainScannerProps } from './UniversalFountainScanner';

const qr = vi.hoisted(() => ({
  shown: '',
  scanner: [] as { onScan: (codes: { rawValue: string }[]) => Promise<void> }[],
}));

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => {
    qr.shown = value;
    return null;
  },
}));
vi.mock('@yudiel/react-qr-scanner', () => ({
  Scanner: (props: (typeof qr.scanner)[number]) => {
    qr.scanner.push(props);
    return null;
  },
}));

const dataset = createBenchmarkDataset(10);
const shown = () => JSON.parse(qr.shown) as { i: number; s: string };
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

async function startSending(data: unknown = dataset, dataType = 'test') {
  render(
    <UniversalFountainGenerator
      onBack={() => undefined}
      dataType={dataType}
      loadData={() => data}
      title="Test"
      description="Test"
      noDataMessage="None"
      autoStart
    />
  );
  await act(async () => undefined);
}

/** Sends the data and returns the first codes that were shown. */
async function getCodes(count: number, data: unknown = dataset): Promise<string[]> {
  await startSending(data);
  const codes = [qr.shown];
  while (codes.length < count) {
    wait(250);
    codes.push(qr.shown);
  }
  cleanup();
  return codes;
}

function startScanning(props: Partial<UniversalFountainScannerProps> = {}) {
  render(
    <UniversalFountainScanner
      onBack={() => undefined}
      dataType="test"
      expectedPacketType="test_fountain_packet"
      saveData={() => undefined}
      validateData={() => true}
      getDataSummary={() => ''}
      title="Test"
      description="Test"
      completionMessage=""
      {...props}
    />
  );
}

async function scan(codes: string[]) {
  for (const rawValue of codes) {
    await act(() => qr.scanner.at(-1)!.onScan([{ rawValue }]));
  }
}

beforeEach(() => {
  // Repeatable randomness, so these tests give the same result every run.
  let seed = 1;
  vi.spyOn(Math, 'random').mockImplementation(() => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 2 ** 32;
  });
  vi.useFakeTimers();
  qr.scanner = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('sender', () => {
  it('changes speed without restarting, repeating work or doubling the timer', async () => {
    await startSending();
    const session = shown().s;
    wait(500);
    expect(shown().i).toBe(2);

    const serialize = vi.spyOn(JSON, 'stringify');
    click('Fast (8/sec)');
    expect(shown()).toMatchObject({ i: 2, s: session });
    wait(500);
    expect(shown()).toMatchObject({ i: 6, s: session });
    expect(serialize.mock.calls.some(([value]) => value === dataset)).toBe(false);

    click('Slow (2/sec)');
    wait(1000);
    expect(shown()).toMatchObject({ i: 8, s: session });
  });

  it('stays paused when the speed changes, and can be stepped by hand', async () => {
    await startSending();
    click('Pause');
    click('Fast (8/sec)');
    wait(3000);
    expect(shown().i).toBe(0);

    const first = qr.shown;
    click('Next code');
    const second = qr.shown;
    click('Previous code');
    expect(qr.shown).toBe(first);
    expect(screen.getByRole('button', { name: 'Previous code' })).toBeDisabled();
    click('Next code');
    expect(qr.shown).toBe(second);
    click('Play');
    wait(125);
    expect(shown().i).toBe(2);
  });

  it('never repeats a code', async () => {
    const codes = await getCodes(60);
    expect(new Set(codes).size).toBe(60);
  });

  it('returns to the settings when stopped', async () => {
    await startSending();
    click('Stop Sending');
    const last = qr.shown;
    wait(2000);
    expect(qr.shown).toBe(last);
    click('Generate & Start Auto-Cycling');
    expect(shown().i).toBe(0);
  });
});

describe('scanner', () => {
  it('finishes a few codes after missing some, without waiting for the same ones', async () => {
    const data = createBenchmarkDataset(25);
    const codes = await getCodes(45, data);
    const saveData = vi.fn();
    startScanning({ saveData });

    await scan(codes.slice(0, 10));
    await scan(codes.slice(16));
    expect(saveData).toHaveBeenCalledOnce();
    expect(saveData).toHaveBeenCalledWith(data);
  });

  it('counts every code, even with no gap between them', async () => {
    const codes = await getCodes(5);
    const onPacketRead = vi.fn();
    startScanning({ onPacketRead });
    await scan([...codes, codes[0] ?? '']);

    expect(onPacketRead.mock.calls.map(([read]) => [read.packetId, read.isUseful])).toEqual([
      [0, true], [1, true], [2, true], [3, true], [4, true], [0, false],
    ]);
    const { sourceBlocks } = onPacketRead.mock.calls[0]![0];
    expect(screen.getAllByText(`${((5 / sourceBlocks) * 100).toFixed(1)}%`)).not.toHaveLength(0);

    // Changed settings would restart the camera loop, so they must survive re-renders.
    const [first] = qr.scanner;
    expect(first).toMatchObject({ formats: ['qr_code'], retryDelay: 50, scanDelay: 0 });
    for (const props of qr.scanner) {
      for (const [name, value] of Object.entries(first!)) {
        if (name !== 'onError') expect(props[name as 'onScan']).toBe(value);
      }
    }
  });

  it('carries on when the sender restarts with the same data', async () => {
    const before = await getCodes(5);
    const after = await getCodes(20);
    const saveData = vi.fn();
    startScanning({ saveData });
    await scan([...before, ...after]);
    expect(saveData).toHaveBeenCalledWith(dataset);
  });

  it('keeps different transfers apart until it is reset', async () => {
    const other = createBenchmarkDataset(25);
    const first = await getCodes(5);
    const second = await getCodes(40, other);
    const saveData = vi.fn();
    const onPacketRead = vi.fn();
    startScanning({ saveData, onPacketRead });

    await scan([...first, ...second]);
    expect(onPacketRead).toHaveBeenCalledTimes(5);
    click('Reset Scanner');
    await scan(second);
    expect(saveData).toHaveBeenCalledWith(other);
  });
});
