import { createDecoder, createEncoder } from 'luby-transform';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FountainSolver, createCodeStream, rebuildFountainData } from './fountainSolver';

const BLOCK_SIZE = 40;

beforeEach(() => {
  // Repeatable randomness, so these tests give the same result every run.
  let seed = 1;
  vi.spyOn(Math, 'random').mockImplementation(() => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 2 ** 32;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const makeData = (length: number) => Uint8Array.from({ length }, () => Math.floor(Math.random() * 256));

/** Scans codes until the data is rebuilt and returns how many were shown. */
function receive(data: Uint8Array, isMissed: (code: number) => boolean, joinAfter = 0): number {
  const encoder = createEncoder(data, BLOCK_SIZE);
  const nextCode = createCodeStream(encoder);
  for (let i = 0; i < joinAfter; i += 1) nextCode();

  const solver = new FountainSolver(encoder.k);
  let shown = 0;
  while (!solver.isComplete) {
    const { indices, data: blockData } = nextCode();
    if (!isMissed(shown)) solver.add(indices, blockData);
    shown += 1;
  }
  expect(rebuildFountainData(solver, encoder)).toEqual(data);
  return shown;
}

describe('fountain codes', () => {
  it.each([1, 39, 40, 41, 700, 1280, 1300, 5000])('rebuilds %i bytes with no wasted codes', length => {
    const data = makeData(length);
    expect(receive(data, () => false)).toBe(createEncoder(data, BLOCK_SIZE).k);
  });

  it('replaces codes missed in the middle with the next few, not a whole new cycle', () => {
    const shown = Array.from({ length: 20 }, () =>
      receive(makeData(1600), code => code >= 20 && code < 26)
    ).sort((a, b) => a - b);
    // 41 blocks and 6 missed codes, so 47 is the best possible.
    expect(shown[0]).toBeGreaterThanOrEqual(47);
    expect(shown[19]).toBeLessThanOrEqual(56);
  });

  it('wastes very few codes on a large transfer, however many are missed', () => {
    for (const missedShare of [0.15, 0.4]) {
      for (let transfer = 0; transfer < 10; transfer += 1) {
        let read = 0;
        const data = makeData(12_000);
        receive(data, () => {
          const isMissed = Math.random() < missedShare;
          if (!isMissed) read += 1;
          return isMissed;
        }, 25);
        const { k } = createEncoder(data, BLOCK_SIZE);
        expect(k).toBeGreaterThan(300);
        expect(read).toBeLessThanOrEqual(k + 15);
      }
    }
  }, 20_000); // Slow on a busy computer.

  it('lets a receiver join late and miss codes throughout', () => {
    expect(receive(makeData(1600), code => code % 5 === 0, 17)).toBeLessThan(100);
  });

  it('solves codes that the luby-transform decoder gets stuck on', () => {
    const encoder = createEncoder(makeData(100), BLOCK_SIZE, false);
    // No code holds a single block, but together they are enough.
    const blocks = [[0, 1, 2], [0, 1], [0, 2]].map(indices => encoder.createBlock(indices));
    const solver = new FountainSolver(encoder.k);
    const decoder = createDecoder();
    for (const block of blocks) {
      expect(solver.add(block.indices, block.data)).toBe(true);
      decoder.addBlock({ ...block, indices: [...block.indices] });
    }
    expect(rebuildFountainData(solver, encoder)).toEqual(encoder.data);
  });

  it('ignores repeats and combinations it already knows', () => {
    const solver = new FountainSolver(3);
    expect([[0], [0, 1], [0, 1], [1]].map(indices => solver.add(indices))).toEqual([true, true, false, false]);
    expect(solver.usefulCodes).toBe(2);
    expect(solver.getUnknownBlock()).toBe(2);
    expect(() => solver.getSourceBlocks()).toThrow();
  });

  it('rejects damaged data', () => {
    const encoder = createEncoder(makeData(100), BLOCK_SIZE);
    const solver = new FountainSolver(encoder.k);
    const nextCode = createCodeStream(encoder);
    while (!solver.isComplete) {
      const { indices, data } = nextCode();
      solver.add(indices, data.map(byte => byte ^ 1));
    }
    expect(() => rebuildFountainData(solver, encoder)).toThrow();
  });
});
