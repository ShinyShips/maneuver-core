import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import QrBenchmarkPage from './QrBenchmarkPage';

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

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const measured = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

async function getCodes(count: number): Promise<string[]> {
  render(<QrBenchmarkPage />);
  click('10 codes');
  click('Send Test Codes');
  await act(async () => undefined);
  click('Generate & Start Auto-Cycling');
  const codes = [qr.shown];
  while (codes.length < count) {
    wait(250);
    codes.push(qr.shown);
  }
  cleanup();
  return codes;
}

async function scan(codes: string[]) {
  for (const rawValue of codes) {
    await act(() => qr.onScan!([{ rawValue }]));
    wait(125);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('measures each attempt on its own after a reset', async () => {
  const abandoned = await getCodes(4);
  const codes = await getCodes(14);
  render(<QrBenchmarkPage />);
  click('Scan Test Codes');

  await scan(abandoned);
  wait(60_000);
  expect(measured('Codes read')).toMatch(/^4,/);

  click('Reset Scanner');
  await scan(codes.slice(0, 5));
  wait(1000);
  expect(measured('Codes read')).toMatch(/^5,/);
  expect(measured('Codes missed')).toBe('0%');

  await scan(codes.slice(5));
  expect(measured('Status')).toBe('complete');
  expect(measured('Codes shown')).toBe('8 (at least 8 needed)');
  // Eight codes 125 ms apart, plus the 1 second wait above. The first attempt isn't included.
  expect(measured('Transfer time')).toMatch(/^1\.9s/);
});
