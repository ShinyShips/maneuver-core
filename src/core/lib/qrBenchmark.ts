import { COMPRESSION_THRESHOLD } from '@/core/lib/compressionUtils';
import { getFountainEstimate } from '@/core/lib/fountainUtils';

/** Test sizes, as the fewest codes needed. The real count can differ slightly. */
export const BENCHMARK_CODE_COUNTS = [10, 25, 50, 100, 200, 300] as const;

/** Time between looks at the camera picture. 500 ms is how the scanner worked before. */
export const BENCHMARK_RETRY_DELAYS_MS = [500, 100, 75, 50, 33] as const;

export interface BenchmarkDataset {
  codeCount: number;
  text: string;
}

/** The same text every time for a given length, and random enough that it barely compresses. */
function createRepeatableText(length: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let seed = 3314;
  let text = '';
  for (let index = 0; index < length; index += 1) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    text += alphabet[seed >>> 26];
  }
  return text;
}

export function createBenchmarkDataset(codeCount: number): BenchmarkDataset {
  let bytes = 260;
  while (getFountainEstimate(bytes).estimatedBlocks < codeCount) bytes += 260;

  // Larger data is compressed first. Each character holds 6 bits, so it shrinks to about 76%.
  const textLength = bytes < COMPRESSION_THRESHOLD ? bytes - 60 : Math.round(bytes / 0.76);
  return { codeCount, text: createRepeatableText(textLength) };
}

/** Rebuilds the expected data and compares it, so a damaged transfer is never counted as good. */
export function isExactBenchmarkDataset(data: unknown): data is BenchmarkDataset {
  const dataset = data as Partial<BenchmarkDataset> | null;
  return (
    BENCHMARK_CODE_COUNTS.some(count => count === dataset?.codeCount) &&
    dataset?.text === createBenchmarkDataset(dataset?.codeCount ?? 0).text
  );
}

export interface BenchmarkPacketRead {
  sessionId: string;
  packetId: number;
  isUseful: boolean;
  sourceBlocks: number;
  payloadBytes: number;
}

export interface QrBenchmarkResult {
  status: 'waiting' | 'receiving' | 'complete' | 'damaged';
  retryDelayMs: number;
  /** Looks at the camera picture, whether or not a code was found. */
  cameraChecksPerSecond: number;
  averageCheckMs: number;
  /** Speed the codes were really changing at, worked out from the code numbers. */
  playbackPerSecond: number;
  codesReadPerSecond: number;
  codesRead: number;
  /** Codes that were read but added nothing new. */
  wastedCodes: number;
  /** Codes that were shown between the first and last read but never read. */
  missedPercent: number;
  codesShown: number;
  /** The fewest codes needed. */
  sourceBlocks: number;
  payloadBytes: number;
  firstReadMs: number | null;
  transferMs: number;
  kilobytesPerSecond: number;
  memoryMb: number | null;
}

const round = (value: number): number => (Number.isFinite(value) ? Math.round(value * 10) / 10 : 0);

/** Collects what one receiving device manages during one transfer. Times are in milliseconds. */
export class QrBenchmarkRecorder {
  private checks = 0;
  private checkMs = 0;
  private firstCheckAt: number | null = null;
  private lastCheckAt = 0;
  private firstReadAt: number | null = null;
  private lastReadAt = 0;
  private sessionId: string | null = null;
  private firstPacketId = 0;
  private lastPacketId = 0;
  private codesShownBefore = 0;
  private codesRead = 0;
  private wastedCodes = 0;
  private sourceBlocks = 0;
  private payloadBytes = 0;
  private outcome: 'complete' | 'damaged' | null = null;

  constructor(
    private readonly retryDelayMs: number,
    /** When scanning started, or null if that isn't known. */
    private readonly startedAt: number | null
  ) {}

  get hasReads(): boolean {
    return this.firstReadAt !== null;
  }

  recordCameraCheck(startedAt: number, endedAt: number): void {
    if (this.outcome) return;
    this.firstCheckAt ??= startedAt;
    this.lastCheckAt = endedAt;
    this.checks += 1;
    this.checkMs += endedAt - startedAt;
  }

  recordRead(read: BenchmarkPacketRead, now: number): void {
    if (this.outcome) return;
    this.sourceBlocks = read.sourceBlocks;
    this.payloadBytes = read.payloadBytes;

    this.firstReadAt ??= now;
    if (read.sessionId !== this.sessionId) {
      // The sender started again, so its code numbers did too.
      this.codesShownBefore = this.getCodesShown();
      this.sessionId = read.sessionId;
      this.firstPacketId = read.packetId;
      this.lastPacketId = read.packetId;
    }
    this.lastPacketId = Math.max(this.lastPacketId, read.packetId);
    this.lastReadAt = now;

    this.codesRead += 1;
    if (!read.isUseful) this.wastedCodes += 1;
  }

  private getCodesShown(): number {
    if (this.sessionId === null) return 0;
    return this.codesShownBefore + this.lastPacketId - this.firstPacketId + 1;
  }

  finish(isExact: boolean): void {
    this.outcome ??= isExact ? 'complete' : 'damaged';
  }

  private getStatus(): QrBenchmarkResult['status'] {
    if (this.outcome) return this.outcome;
    return this.firstReadAt === null ? 'waiting' : 'receiving';
  }

  getResult(memoryBytes: number | null = null): QrBenchmarkResult {
    const codesShown = this.getCodesShown();
    const transferMs = this.firstReadAt === null ? 0 : this.lastReadAt - this.firstReadAt;
    const perSecond = (count: number, ms: number) => (ms > 0 ? round((count * 1000) / ms) : 0);
    const checkingMs = this.firstCheckAt === null ? 0 : this.lastCheckAt - this.firstCheckAt;

    return {
      status: this.getStatus(),
      retryDelayMs: this.retryDelayMs,
      cameraChecksPerSecond: perSecond(this.checks, checkingMs),
      averageCheckMs: round(this.checkMs / this.checks),
      playbackPerSecond: perSecond(codesShown - 1, transferMs),
      codesReadPerSecond: perSecond(this.codesRead - 1, transferMs),
      codesRead: this.codesRead,
      wastedCodes: this.wastedCodes,
      missedPercent: round(((codesShown - this.codesRead) / codesShown) * 100),
      codesShown,
      sourceBlocks: this.sourceBlocks,
      payloadBytes: this.payloadBytes,
      firstReadMs:
        this.firstReadAt === null || this.startedAt === null
          ? null
          : Math.round(this.firstReadAt - this.startedAt),
      transferMs: Math.round(transferMs),
      kilobytesPerSecond:
        this.outcome === 'complete' ? perSecond(this.payloadBytes / 1000, transferMs) : 0,
      memoryMb: memoryBytes === null ? null : round(memoryBytes / 1_000_000),
    };
  }
}
