import { gzip } from 'pako';
import { describe, expect, it } from 'vitest';
import { shouldUseCompression } from './compressionUtils';
import { getFountainEstimate } from './fountainUtils';
import {
  BENCHMARK_CODE_COUNTS,
  QrBenchmarkRecorder,
  createBenchmarkDataset,
  isExactBenchmarkDataset,
} from './qrBenchmark';

describe('benchmark dataset', () => {
  it.each(BENCHMARK_CODE_COUNTS)('is repeatable and needs about %i codes', target => {
    const dataset = createBenchmarkDataset(target);
    const json = JSON.stringify(dataset);
    const sentBytes = shouldUseCompression(dataset, json) ? gzip(json).length : json.length;
    const codes = getFountainEstimate(sentBytes).estimatedBlocks;

    expect(createBenchmarkDataset(target)).toEqual(dataset);
    expect(Math.abs(codes - target)).toBeLessThanOrEqual(Math.max(2, target * 0.05));
  });

  it('spots data that changed during the transfer', () => {
    const dataset = createBenchmarkDataset(10);
    expect(isExactBenchmarkDataset(dataset)).toBe(true);
    expect(isExactBenchmarkDataset({ ...dataset, text: `x${dataset.text.slice(1)}` })).toBe(false);
    expect(isExactBenchmarkDataset(null)).toBe(false);
  });
});

describe('QrBenchmarkRecorder', () => {
  const read = (packetId: number, isUseful: boolean, sessionId = 'first') => ({
    sessionId,
    packetId,
    isUseful,
    sourceBlocks: 4,
    payloadBytes: 1500,
  });

  it('works out playback speed and missed codes from the code numbers', () => {
    const recorder = new QrBenchmarkRecorder(50, 1000);
    recorder.recordCameraCheck(1900, 1910);
    recorder.recordCameraCheck(2390, 2400);

    // Four codes a second, joining at code 10 and missing code 12.
    recorder.recordRead(read(10, true), 2000);
    recorder.recordRead(read(11, true), 2250);
    recorder.recordRead(read(13, false), 2750);
    recorder.recordRead(read(14, true), 3000);
    recorder.recordRead(read(15, true), 3250);
    expect(recorder.getResult().status).toBe('receiving');
    recorder.finish(true);
    recorder.recordRead(read(99, false), 9000);

    expect(recorder.getResult()).toMatchObject({
      status: 'complete',
      firstReadMs: 1000,
      transferMs: 1250,
      playbackPerSecond: 4,
      codesShown: 6,
      codesRead: 5,
      wastedCodes: 1,
      sourceBlocks: 4,
      missedPercent: 16.7,
      kilobytesPerSecond: 1.2,
      cameraChecksPerSecond: 4,
      averageCheckMs: 10,
    });
  });

  it('keeps counting correctly when the sender starts again', () => {
    const recorder = new QrBenchmarkRecorder(50, null);
    // Codes 5 to 8 with one missed, then the sender restarts and code 1 is missed.
    [5, 6, 8].forEach((id, index) => recorder.recordRead(read(id, true), index * 250));
    [0, 2].forEach((id, index) => recorder.recordRead(read(id, true, 'second'), 1000 + index * 500));

    expect(recorder.getResult()).toMatchObject({
      codesRead: 5,
      codesShown: 7,
      missedPercent: 28.6,
      firstReadMs: null,
    });
  });

  it('reports zeros before anything is scanned', () => {
    expect(new QrBenchmarkRecorder(50, 0).getResult()).toMatchObject({
      status: 'waiting',
      playbackPerSecond: 0,
      missedPercent: 0,
      averageCheckMs: 0,
      firstReadMs: null,
    });
  });
});
