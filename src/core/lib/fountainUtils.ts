export interface FountainEstimate {
  blockSize: number;
  estimatedBlocks: number;
}

/** How fast the QR codes change. This doesn't affect how the codes are made. */
export const PLAYBACK_SPEEDS = [
  { label: 'Slow (2/sec)', intervalMs: 500 },
  { label: 'Normal (4/sec)', intervalMs: 250 },
  { label: 'Fast (8/sec)', intervalMs: 125 },
] as const;

export const DEFAULT_PLAYBACK_INTERVAL_MS: number = 250;

/** Time to show this many codes. A receiver that misses some needs a little longer. */
export function formatPlaybackTime(codeCount: number, intervalMs: number): string {
  const seconds = (codeCount * intervalMs) / 1000;
  return seconds < 1 ? 'under 1s' : `~${Math.round(seconds)}s`;
}

/** How data of this size is split up. A receiver needs at least one code per block. */
export function getFountainEstimate(payloadBytes: number): FountainEstimate {
  let blockSize = 620;
  if (payloadBytes <= 3_000) blockSize = 260;
  else if (payloadBytes <= 120_000) blockSize = 520;

  return {
    blockSize,
    estimatedBlocks: Math.ceil(payloadBytes / blockSize)
  };
}
