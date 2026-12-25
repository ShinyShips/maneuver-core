/**
 * Universal QR Fountain Code Generator
 * Framework component - game-agnostic
 * 
 * Shows an endless run of QR codes using Luby Transform fountain codes, so a receiver never has to
 * wait for one it missed. Supports playback speeds, pausing, and smart compression.
 */

import { useState, useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/core/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/core/components/ui/card";
import { Alert, AlertDescription } from "@/core/components/ui/alert";
import { toast } from "sonner";
import { createEncoder, blockToBinary } from "luby-transform";
import { fromUint8Array } from "js-base64";
import { Play, Pause, SkipForward, SkipBack } from "lucide-react";
import {
  shouldUseCompression,
  getCompressionStats,
  compressData,
  MIN_FOUNTAIN_SIZE_COMPRESSED,
  MIN_FOUNTAIN_SIZE_UNCOMPRESSED
} from "@/core/lib/compressionUtils";
import {
  DEFAULT_PLAYBACK_INTERVAL_MS,
  PLAYBACK_SPEEDS,
  formatPlaybackTime,
  getFountainEstimate
} from "@/core/lib/fountainUtils";
import { buildCompactPacketJson } from "@/core/lib/fountainPacket";
import { createCodeStream } from "@/core/lib/fountainSolver";

type EncodedBlock = Parameters<typeof blockToBinary>[0];

/** One QR code, ready to show. */
interface FountainCode {
  number: number;
  qrPayload: string;
  block: EncodedBlock;
}

/** How many past codes the Previous button can go back through. */
const MAX_CODE_HISTORY = 100;

export interface UniversalFountainGeneratorProps {
  onBack: () => void;
  onSwitchToScanner?: () => void;
  dataType: string;
  loadData: () => Promise<unknown> | unknown;
  compressData?: (data: unknown, originalJson?: string) => Uint8Array;
  title: string;
  description: string;
  noDataMessage: string;
  settingsContent?: ReactNode;
  /** Show the codes as soon as the data loads, using the default settings. */
  autoStart?: boolean;
}

function PlaybackSpeedButtons({ value, onChange }: { value: number; onChange: (intervalMs: number) => void }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {PLAYBACK_SPEEDS.map((speed) => (
        <Button
          key={speed.intervalMs}
          variant={value === speed.intervalMs ? "default" : "outline"}
          aria-pressed={value === speed.intervalMs}
          size="sm"
          onClick={() => onChange(speed.intervalMs)}
          className="text-xs"
        >
          {speed.label}
        </Button>
      ))}
    </div>
  );
}

export const UniversalFountainGenerator = ({
  onBack,
  onSwitchToScanner,
  dataType,
  loadData,
  compressData: customCompress,
  title,
  description,
  noDataMessage,
  settingsContent,
  autoStart = false
}: UniversalFountainGeneratorProps) => {
  /** Null while the settings are showing. */
  const [currentCode, setCurrentCode] = useState<FountainCode | null>(null);
  const [data, setData] = useState<unknown>(null);
  const [cycleSpeed, setCycleSpeed] = useState(DEFAULT_PLAYBACK_INTERVAL_MS);
  const [compressionInfo, setCompressionInfo] = useState<string>('');
  const [isPaused, setIsPaused] = useState(false);
  const makeNextCodeRef = useRef<(() => FountainCode) | null>(null);
  const historyRef = useRef<FountainCode[]>([]);
  const historyIndexRef = useRef(-1);
  const hasAutoStartedRef = useRef(false);
  const pageRef = useRef<HTMLDivElement>(null);

  // Load data on mount
  useEffect(() => {
    const loadDataAsync = async () => {
      try {
        const loadedData = await loadData();
        setData(loadedData);

        if (import.meta.env.DEV) {
          if (loadedData) {
            console.log(`Loaded ${dataType} data for fountain codes:`, loadedData);
          } else {
            console.log(`No ${dataType} data found`);
          }
        }
      } catch (error) {
        console.error(`Error loading ${dataType} data:`, error);
        toast.error(`Error loading ${dataType} data: ` + (error instanceof Error ? error.message : String(error)));
        setData(null);
      }
    };

    loadDataAsync();
  }, [loadData, dataType]);

  /** Shows the next code, making a new one unless the user has gone back to an earlier code. */
  const showNextCode = useCallback(() => {
    const history = historyRef.current;
    if (historyIndexRef.current >= history.length - 1) {
      const nextCode = makeNextCodeRef.current?.();
      if (!nextCode) return;
      history.push(nextCode);
      if (history.length > MAX_CODE_HISTORY) history.shift();
      historyIndexRef.current = history.length - 1;
    } else {
      historyIndexRef.current += 1;
    }
    setCurrentCode(history[historyIndexRef.current] ?? null);
  }, []);

  const showPreviousCode = () => {
    const previousCode = historyRef.current[historyIndexRef.current - 1];
    if (!previousCode) return;
    historyIndexRef.current -= 1;
    setCurrentCode(previousCode);
  };

  const stopSending = () => {
    makeNextCodeRef.current = null;
    historyRef.current = [];
    historyIndexRef.current = -1;
    setCurrentCode(null);
    setIsPaused(false);
  };

  const startSending = () => {
    if (!data) {
      toast.error(`No ${dataType} data available`);
      return;
    }

    let encodedData: Uint8Array;
    let currentCompressionInfo = '';

    // Cache JSON string to avoid duplicate serialization
    const jsonString = JSON.stringify(data);

    // Check if custom compression is provided
    if (customCompress && shouldUseCompression(data, jsonString)) {
      if (import.meta.env.DEV) {
        console.log(`🗜️ Using custom compression for ${dataType} data...`);
      }
      encodedData = customCompress(data, jsonString);
      const stats = getCompressionStats(data, encodedData, jsonString);
      currentCompressionInfo = `Custom compression: ${stats.originalSize} → ${stats.compressedSize} bytes (${(100 - stats.compressionRatio * 100).toFixed(1)}% reduction, ${stats.estimatedQRReduction})`;
      toast.success(`Compressed ${dataType} data: ${(100 - stats.compressionRatio * 100).toFixed(1)}% size reduction!`);
    } else if (shouldUseCompression(data, jsonString)) {
      // Use standard compression
      if (import.meta.env.DEV) {
        console.log(`🗜️ Using standard compression for ${dataType} data...`);
      }
      encodedData = compressData(data, jsonString);
      const stats = getCompressionStats(data, encodedData, jsonString);
      currentCompressionInfo = `Standard compression: ${stats.originalSize} → ${stats.compressedSize} bytes (${(100 - stats.compressionRatio * 100).toFixed(1)}% reduction, ${stats.estimatedQRReduction})`;
      toast.success(`Compressed data: ${(100 - stats.compressionRatio * 100).toFixed(1)}% size reduction!`);
    } else {
      // No compression - use standard JSON encoding
      encodedData = new TextEncoder().encode(jsonString);
      currentCompressionInfo = `Standard JSON: ${encodedData.length} bytes`;
    }

    // Store compression info for display
    setCompressionInfo(currentCompressionInfo);

    // Validate data size - need sufficient data for meaningful fountain codes
    const isCompressed = currentCompressionInfo.toLowerCase().includes('compress');
    const minDataSize = isCompressed ? MIN_FOUNTAIN_SIZE_COMPRESSED : MIN_FOUNTAIN_SIZE_UNCOMPRESSED;

    if (encodedData.length < minDataSize) {
      toast.error(`${dataType} data is too small (${encodedData.length} bytes). Need at least ${minDataSize} bytes for fountain code generation.`);
      console.warn(`Data too small for fountain codes: ${encodedData.length} bytes (min: ${minDataSize})`);
      return;
    }

    if (import.meta.env.DEV) {
      console.log(`📊 ${currentCompressionInfo}`);
    }

    const { blockSize } = getFountainEstimate(encodedData.length);
    const encoder = createEncoder(encodedData, blockSize);
    const sessionId = `${dataType}_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

    const buildQrPayload = (block: EncodedBlock, packetId: number) => {
      const packet = {
        type: `${dataType}_fountain_packet`,
        sessionId,
        packetId,
        data: fromUint8Array(blockToBinary(block))
      };
      return buildCompactPacketJson(packet);
    };

    let codeNumber = 0;
    const nextBlock = createCodeStream(encoder);

    if (import.meta.env.DEV) {
      console.log(`📊 Fountain codes: ${encoder.k} blocks @ ${blockSize} bytes/block`);
    }

    makeNextCodeRef.current = () => {
      const block = nextBlock();
      codeNumber += 1;
      return {
        number: codeNumber,
        qrPayload: buildQrPayload(block, codeNumber - 1),
        block
      };
    };
    historyRef.current = [];
    historyIndexRef.current = -1;
    setIsPaused(false); // Start playing automatically
    showNextCode();
  };

  // Runs once, so stopping can still return to the settings.
  useEffect(() => {
    if (!autoStart || !data || hasAutoStartedRef.current) return;
    hasAutoStartedRef.current = true;
    startSending();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, data]);

  // Keeps showing new codes until stopped. There is only ever one timer.
  const isSending = currentCode !== null;
  useEffect(() => {
    if (!isSending || isPaused) return;
    const interval = setInterval(showNextCode, cycleSpeed);
    return () => clearInterval(interval);
  }, [isSending, cycleSpeed, isPaused, showNextCode]);

  // The settings can be long, so go back up to where the QR code appears.
  useEffect(() => {
    if (isSending) pageRef.current?.scrollIntoView?.({ block: 'start' });
  }, [isSending]);

  const togglePlayPause = () => {
    setIsPaused(!isPaused);
  };

  // Only recalculated when the data changes. Playback re-renders up to eight times a second, and
  // converting a large dataset to text each time would slow it down.
  const dataSizeInfo = useMemo(() => {
    if (!data) return null;

    const jsonString = JSON.stringify(data);
    const useCompression = shouldUseCompression(data, jsonString);
    const minSize = useCompression ? MIN_FOUNTAIN_SIZE_COMPRESSED : MIN_FOUNTAIN_SIZE_UNCOMPRESSED;

    const encodedData = new TextEncoder().encode(jsonString);

    return {
      size: encodedData.length,
      sufficient: encodedData.length >= minSize,
      compressed: useCompression
    };
  }, [data]);
  const isDataSufficient = dataSizeInfo?.sufficient ?? false;

  return (
    <div
      ref={pageRef}
      className={`min-h-screen w-full flex flex-col items-center gap-6 px-4 pb-32 scroll-mt-16 ${isSending ? "pt-4" : "pt-16"}`}
    >
      <div className="flex flex-col items-center gap-4 max-w-md w-full pb-4">
        {/* Navigation Header */}
        <div className="flex items-center justify-between w-full">
          <Button
            onClick={onBack}
            variant="ghost"
            size="sm"
            className="flex items-center gap-2"
          >
            ← Back
          </Button>
          {onSwitchToScanner && (
            <Button
              onClick={onSwitchToScanner}
              variant="outline"
              size="sm"
            >
              Switch to Scanner
            </Button>
          )}
        </div>

        {/* Title and Description - shown below the QR code while sending */}
        {!currentCode && (
          <Card className="w-full">
            <CardHeader>
              <CardTitle>{title}</CardTitle>
              <CardDescription>{description}</CardDescription>
            </CardHeader>
          </Card>
        )}

        {/* Generation Controls - Only show while no codes are playing */}
        {!currentCode ? (
          <Card className="w-full">
            <CardHeader>
              <CardTitle className="text-lg">Generator Settings</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Speed Selection */}
              <div className="w-full">
                <p className="text-sm font-medium mb-2 text-center">Speed:</p>
                <PlaybackSpeedButtons value={cycleSpeed} onChange={setCycleSpeed} />
              </div>

              {settingsContent && (
                <div className="pt-2 border-t">
                  {settingsContent}
                </div>
              )}

              <Button
                onClick={startSending}
                className="w-full h-12"
                disabled={!isDataSufficient}
              >
                Generate & Start Auto-Cycling
              </Button>

              {!data ? (
                <Alert variant="destructive">
                  <AlertDescription>
                    {noDataMessage}
                  </AlertDescription>
                </Alert>
              ) : !isDataSufficient ? (
                <Alert variant="destructive">
                  <AlertDescription className="col-span-2">
                    {dataType} data is too small ({dataSizeInfo?.size || 0} bytes).
                    Need at least {dataSizeInfo?.compressed ? MIN_FOUNTAIN_SIZE_COMPRESSED : MIN_FOUNTAIN_SIZE_UNCOMPRESSED} bytes for fountain code generation.
                    {dataSizeInfo?.compressed && ' (Compressed data threshold)'}
                  </AlertDescription>
                </Alert>
              ) : null}
            </CardContent>
          </Card>
        ) : (
          <div className="flex flex-col items-center gap-4 w-full">
            {/* QR Code Display - as wide as fits on the screen, but always big enough to scan */}
            <div className="w-full max-w-[max(20.5rem,calc(100dvh-15rem))] bg-white p-3 sm:p-4 rounded-lg shadow-lg">
              <QRCodeSVG
                value={currentCode.qrPayload}
                size={300}
                level="L"
                includeMargin={false}
                className="w-full h-auto"
              />
            </div>

            {/* Play/Pause and Step Controls */}
            <div className="flex items-center gap-2 w-full">
              <Button
                onClick={showPreviousCode}
                variant="outline"
                size="sm"
                className="flex-1"
                aria-label="Previous code"
                disabled={currentCode.number === 1}
              >
                <SkipBack className="h-4 w-4" />
              </Button>
              <Button
                onClick={togglePlayPause}
                variant={isPaused ? "default" : "secondary"}
                size="sm"
                className="flex-2"
              >
                {isPaused ? <Play className="h-4 w-4 mr-1" /> : <Pause className="h-4 w-4 mr-1" />}
                {isPaused ? "Play" : "Pause"}
              </Button>
              <Button
                onClick={showNextCode}
                variant="outline"
                size="sm"
                className="flex-1"
                aria-label="Next code"
              >
                <SkipForward className="h-4 w-4" />
              </Button>
            </div>

            {/* Speed Selection */}
            <div className="w-full">
              <PlaybackSpeedButtons value={cycleSpeed} onChange={setCycleSpeed} />
            </div>

            <Button
              onClick={stopSending}
              variant="secondary"
              className="w-full"
            >
              Stop Sending
            </Button>

            {/* Transfer Info */}
            <Card className="w-full">
              <CardHeader>
                <CardTitle>{title}</CardTitle>
                <CardDescription>{description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-sm text-muted-foreground">
                <p>
                  Showing code #{currentCode.number}. The other device needs about {currentCode.block.k} codes
                  ({formatPlaybackTime(currentCode.block.k, cycleSpeed)}).
                </p>
                <p>
                  New codes keep coming, so a missed code doesn't matter. If it misses a lot, choose a slower
                  speed, or pause and step through the codes one at a time.
                </p>
                {compressionInfo && <p className="text-xs">{compressionInfo}</p>}
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
};
