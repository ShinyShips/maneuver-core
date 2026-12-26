import { describe, expect, it } from 'vitest';
import { getFountainEstimate } from './fountainUtils';

describe('getFountainEstimate', () => {
  it('keeps block estimates monotonic for smaller payloads', () => {
    const larger = getFountainEstimate(12000).estimatedBlocks;
    const medium = getFountainEstimate(10000).estimatedBlocks;
    const smaller = getFountainEstimate(8000).estimatedBlocks;

    expect(medium).toBeLessThanOrEqual(larger);
    expect(smaller).toBeLessThanOrEqual(medium);
  });
});
