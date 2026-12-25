/**
 * QR transfer speed test. Only available in development builds.
 * It sends a fixed random dataset, so it never reads or changes scouting data.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { BarcodeDetector } from 'barcode-detector/ponyfill';
import { toast } from 'sonner';
import { UniversalFountainGenerator } from '@/core/components/data-transfer/UniversalFountainGenerator';
import {
  QR_RETRY_DELAY_MS,
  UniversalFountainScanner,
  type FountainPacketRead,
} from '@/core/components/data-transfer/UniversalFountainScanner';
import { Button } from '@/core/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/core/components/ui/card';
import {
  BENCHMARK_CODE_COUNTS,
  BENCHMARK_RETRY_DELAYS_MS,
  QrBenchmarkRecorder,
  createBenchmarkDataset,
  isExactBenchmarkDataset,
  type QrBenchmarkResult,
} from '@/core/lib/qrBenchmark';

const DATA_TYPE = 'qr-benchmark';

/** Times each look at the camera picture, which the scanner library doesn't report. */
function watchCameraChecks(onCheck: (startedAt: number, endedAt: number) => void): () => void {
  const originalDetect = BarcodeDetector.prototype.detect;
  BarcodeDetector.prototype.detect = async function (...args) {
    const startedAt = performance.now();
    try {
      return await originalDetect.apply(this, args);
    } finally {
      onCheck(startedAt, performance.now());
    }
  };
  return () => {
    BarcodeDetector.prototype.detect = originalDetect;
  };
}

/** Only Chromium browsers report memory. */
const readMemoryBytes = (): number | null =>
  (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ??
  null;

const describeResult = (result: QrBenchmarkResult): [string, string][] => [
  ['Status', result.status],
  ['Camera check interval', `${result.retryDelayMs} ms`],
  ['Camera checks', `${result.cameraChecksPerSecond}/sec, ${result.averageCheckMs} ms each`],
  ['Actual playback speed', `${result.playbackPerSecond}/sec`],
  ['Codes read', `${result.codesRead}, ${result.codesReadPerSecond}/sec`],
  ['Codes that added nothing', String(result.wastedCodes)],
  ['Codes missed', `${result.missedPercent}%`],
  ['Codes shown', `${result.codesShown} (at least ${result.sourceBlocks} needed)`],
  ['Data size', `${result.payloadBytes} bytes`],
  ['Time to first code', result.firstReadMs === null ? '-' : `${result.firstReadMs} ms`],
  ['Transfer time', `${(result.transferMs / 1000).toFixed(1)}s, ${result.kilobytesPerSecond} KB/s`],
  ['Memory', result.memoryMb === null ? 'not reported' : `${result.memoryMb} MB`],
];

function ReceiveTest({
  retryDelay,
  onBack,
  onFinished,
}: {
  retryDelay: number;
  onBack: () => void;
  onFinished: (result: QrBenchmarkResult) => void;
}) {
  const [firstRecorder] = useState(() => new QrBenchmarkRecorder(retryDelay, performance.now()));
  const recorderRef = useRef(firstRecorder);
  const [result, setResult] = useState(() => firstRecorder.getResult());

  useEffect(
    () =>
      watchCameraChecks((startedAt, endedAt) =>
        recorderRef.current.recordCameraCheck(startedAt, endedAt)
      ),
    []
  );

  useEffect(() => {
    const timer = setInterval(
      () => setResult(recorderRef.current.getResult(readMemoryBytes())),
      1000
    );
    return () => clearInterval(timer);
  }, []);

  const handleRead = useCallback(
    (read: FountainPacketRead) => {
      // Measure each attempt on its own, so a reset doesn't mix two of them together.
      if (read.isFirst && recorderRef.current.hasReads) {
        recorderRef.current = new QrBenchmarkRecorder(retryDelay, null);
      }
      recorderRef.current.recordRead(read, performance.now());
    },
    [retryDelay]
  );

  // Damaged data is accepted here so that it is recorded as a failure instead of being ignored.
  const handleData = (data: unknown) => {
    recorderRef.current.finish(isExactBenchmarkDataset(data));
    const finalResult = recorderRef.current.getResult(readMemoryBytes());
    setResult(finalResult);
    onFinished(finalResult);
  };

  return (
    <>
      <UniversalFountainScanner
        onBack={onBack}
        dataType={DATA_TYPE}
        expectedPacketType={`${DATA_TYPE}_fountain_packet`}
        saveData={handleData}
        validateData={() => true}
        getDataSummary={() => 'Speed test data'}
        title="QR Speed Test"
        description="Scan the codes from the sending device"
        completionMessage="Speed test finished. No data was saved."
        onComplete={onBack}
        retryDelay={retryDelay}
        onPacketRead={handleRead}
      />
      <Card className="mx-auto mb-24 w-full max-w-md">
        <CardHeader>
          <CardTitle>Measurements</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
            {describeResult(result).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </>
  );
}

function OptionButtons({
  label,
  options,
  value,
  unit,
  onChange,
}: {
  label: string;
  options: readonly number[];
  value: number;
  unit: string;
  onChange: (value: number) => void;
}) {
  return (
    <div role="group" aria-label={label} className="space-y-2">
      <p className="text-sm font-medium">{label}</p>
      <div className="grid grid-cols-3 gap-2">
        {options.map(option => (
          <Button
            key={option}
            size="sm"
            variant={option === value ? 'default' : 'outline'}
            aria-pressed={option === value}
            onClick={() => onChange(option)}
          >
            {option} {unit}
          </Button>
        ))}
      </div>
    </div>
  );
}

export default function QrBenchmarkPage() {
  const [mode, setMode] = useState<'setup' | 'send' | 'receive'>('setup');
  const [codeCount, setCodeCount] = useState<number>(50);
  const [retryDelay, setRetryDelay] = useState<number>(QR_RETRY_DELAY_MS);
  const [results, setResults] = useState<QrBenchmarkResult[]>([]);

  const loadData = useCallback(() => createBenchmarkDataset(codeCount), [codeCount]);
  const goToSetup = () => setMode('setup');

  const copyResults = async () => {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify({ device: navigator.userAgent, results }, null, 2)
      );
      toast.success('Results copied');
    } catch {
      toast.error('Could not copy the results');
    }
  };

  if (mode === 'send') {
    return (
      <UniversalFountainGenerator
        onBack={goToSetup}
        dataType={DATA_TYPE}
        loadData={loadData}
        title="QR Speed Test"
        description={`Sends about ${codeCount} codes of test data`}
        noDataMessage="No test data"
      />
    );
  }

  if (mode === 'receive') {
    return (
      <ReceiveTest
        retryDelay={retryDelay}
        onBack={goToSetup}
        onFinished={result => setResults(previous => [...previous, result])}
      />
    );
  }

  return (
    <div className="mx-auto w-full max-w-md space-y-4 px-4 pt-6 pb-24">
      <h1 className="text-2xl font-bold">QR Speed Test</h1>
      <p className="text-sm text-muted-foreground">
        Open this page on two devices. One shows codes and the other scans them. Scouting data is
        not used or changed.
      </p>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Sending device</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <OptionButtons
            label="Test size"
            options={BENCHMARK_CODE_COUNTS}
            value={codeCount}
            unit="codes"
            onChange={setCodeCount}
          />
          <Button className="w-full" onClick={() => setMode('send')}>
            Send Test Codes
          </Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Receiving device</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <OptionButtons
            label="Time between camera checks"
            options={BENCHMARK_RETRY_DELAYS_MS}
            value={retryDelay}
            unit="ms"
            onChange={setRetryDelay}
          />
          <Button className="w-full" onClick={() => setMode('receive')}>
            Scan Test Codes
          </Button>
        </CardContent>
      </Card>
      {results.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Results on this device</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <ol className="space-y-1 text-sm">
              {results.map((result, index) => (
                <li key={index}>
                  {result.retryDelayMs} ms checks, {result.playbackPerSecond}/sec playback:{' '}
                  {result.status} in {(result.transferMs / 1000).toFixed(1)}s, missed{' '}
                  {result.missedPercent}%
                </li>
              ))}
            </ol>
            <Button variant="outline" className="w-full" onClick={copyResults}>
              Copy Results
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
