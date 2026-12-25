import { createDecoder, type createEncoder } from 'luby-transform';

type FountainEncoder = ReturnType<typeof createEncoder>;
type FountainBlock = ReturnType<FountainEncoder['createBlock']>;

interface Equation {
  /** One bit for each source block that is mixed into `data`. */
  mask: Uint32Array;
  data: Uint8Array;
}

const NO_DATA = new Uint8Array();

function xorInto(target: Uint8Array | Uint32Array, source: Uint8Array | Uint32Array): void {
  for (let i = 0; i < target.length; i += 1) target[i] = (target[i] ?? 0) ^ (source[i] ?? 0);
}

/** The lowest source block in the mask, or -1 if it is empty. */
function getFirstBlock(mask: Uint32Array): number {
  for (let word = 0; word < mask.length; word += 1) {
    const bits = mask[word] ?? 0;
    if (bits !== 0) return word * 32 + (31 - Math.clz32(bits & -bits));
  }
  return -1;
}

/**
 * Rebuilds data from fountain codes.
 *
 * The data is split into `blockCount` source blocks, and each code holds several of them mixed
 * together. This treats every code as an equation and solves them all together (Gaussian
 * elimination), so no particular code is ever needed. The decoder in `luby-transform` only solves
 * one block at a time, and can get stuck when it already has enough codes.
 */
export class FountainSolver {
  private readonly equations: (Equation | undefined)[];
  private solved = 0;

  constructor(readonly blockCount: number) {
    this.equations = Array.from({ length: blockCount }, () => undefined);
  }

  /** How many codes have helped so far. The data can be rebuilt when this reaches `blockCount`. */
  get usefulCodes(): number {
    return this.solved;
  }

  get isComplete(): boolean {
    return this.solved === this.blockCount;
  }

  /** Returns whether this code added anything new. Data can be left out just to check that. */
  add(indices: readonly number[], blockData: Uint8Array = NO_DATA): boolean {
    const mask = new Uint32Array(Math.ceil(this.blockCount / 32));
    for (const index of indices) mask[index >>> 5] = (mask[index >>> 5] ?? 0) ^ (1 << (index & 31));
    const data = blockData.slice();

    for (let block = getFirstBlock(mask); block !== -1; block = getFirstBlock(mask)) {
      const known = this.equations[block];
      if (!known) {
        this.equations[block] = { mask, data };
        this.solved += 1;
        return true;
      }
      xorInto(mask, known.mask);
      xorInto(data, known.data);
    }
    return false;
  }

  /** A source block that is still unknown. A code holding only this block always helps. */
  getUnknownBlock(): number {
    return this.equations.findIndex(equation => equation === undefined);
  }

  /** The original source blocks, in order. Only call this once `isComplete` is true. */
  getSourceBlocks(): Uint8Array[] {
    // Each equation only mixes in later blocks, so working backwards solves them all.
    const blocks: Uint8Array[] = [];
    for (let block = this.blockCount - 1; block >= 0; block -= 1) {
      const equation = this.equations[block];
      if (!equation) throw new Error('More codes are needed');
      const data = equation.data.slice();
      for (let other = block + 1; other < this.blockCount; other += 1) {
        const isMixedIn = ((equation.mask[other >>> 5] ?? 0) >>> (other & 31)) & 1;
        const otherData = blocks[other];
        if (isMixedIn && otherData) xorInto(data, otherData);
      }
      blocks[block] = data;
    }
    return blocks;
  }
}

/** Joins the solved blocks back together. Throws if the result doesn't match its checksum. */
export function rebuildFountainData(
  solver: FountainSolver,
  { bytes, checksum }: { bytes: number; checksum: number }
): Uint8Array {
  const decoder = createDecoder();
  solver.getSourceBlocks().forEach((data, index) => {
    decoder.addBlock({ k: solver.blockCount, bytes, checksum, indices: [index], data });
  });
  const data = decoder.getDecoded();
  if (!data) throw new Error('The data could not be rebuilt');
  return data;
}

/**
 * How many source blocks to mix into each code. With fewer, some blocks are rarely included and the
 * last gaps take many extra codes to fill. More would only make the QR codes denser.
 */
const BLOCKS_PER_CODE = 12;

/** Random codes to try before falling back to one that is certain to help. */
const MAX_DRAWS = 200;

function pickRandomBlocks(blockCount: number): number[] {
  // Adding one half of the time matters. Codes that all mix an even number of blocks can only ever
  // be combined into other even mixes, so they could never give the last block on its own.
  const size = Math.max(1, Math.min(BLOCKS_PER_CODE, Math.floor(blockCount / 2)));
  const target = Math.min(blockCount, size + (Math.random() < 0.5 ? 1 : 0));
  const picked = new Set<number>();
  while (picked.size < target) picked.add(Math.floor(Math.random() * blockCount));
  return [...picked];
}

/**
 * Makes new codes forever. It skips codes that add nothing to the ones before them, so a receiver
 * that misses none finishes in the fewest possible codes. After that it starts another round, and
 * those codes fill whatever gaps a receiver has.
 */
export function createCodeStream(encoder: FountainEncoder): () => FountainBlock {
  let round = new FountainSolver(encoder.k);

  return () => {
    if (round.isComplete) round = new FountainSolver(encoder.k);
    for (let draw = 0; draw < MAX_DRAWS; draw += 1) {
      const indices = pickRandomBlocks(encoder.k);
      if (round.add(indices)) return encoder.createBlock(indices);
    }
    const indices = [round.getUnknownBlock()];
    round.add(indices);
    return encoder.createBlock(indices);
  };
}
