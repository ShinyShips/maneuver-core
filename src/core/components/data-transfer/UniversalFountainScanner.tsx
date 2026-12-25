/**
 * Universal QR Fountain Code Scanner
 * Framework component - game-agnostic
 * 
 * Scans QR codes and reconstructs data using fountain codes (see fountainSolver.ts).
 * Supports compression detection, progress tracking, and custom data validation.
 */

import { useState, useRef, useCallback, useEffect, type ComponentProps } from "react";
import { Scanner } from "@yudiel/react-qr-scanner";
import { Button } from "@/core/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/core/components/ui/card";
import { Badge } from "@/core/components/ui/badge";
import { Progress } from "@/core/components/ui/progress";
import { Alert, AlertDescription, AlertTitle } from "@/core/components/ui/alert";
import { toast } from "sonner";
import { binaryToBlock } from "luby-transform";
import { toUint8Array } from "js-base64";
import { ArrowLeft, CheckCircle } from "lucide-react";
import * as pako from 'pako';
import { parseScannedFountainPacket } from "@/core/lib/fountainPacket";
import { FountainSolver, rebuildFountainData } from "@/core/lib/fountainSolver";

/**
 * Time between looks at the camera picture. It must be well below the time each code is shown
 * (125 ms at the fastest speed) so every code gets more than one chance to be read.
 */
export const QR_RETRY_DELAY_MS = 50;

// Kept outside the component so a re-render never restarts the camera loop.
const SCANNER_COMPONENTS = { finder: false };
const SCANNER_FORMATS: NonNullable<ComponentProps<typeof Scanner>['formats']> = ['qr_code'];
const SCANNER_STYLES = {
  video: { borderRadius: "7.5%", width: "100%", height: "100%", objectFit: "cover" }
} as const;

/** One code read from the camera. Used by the development speed test. */
export interface FountainPacketRead {
  /** Whether this code started a new transfer, such as after a reset. */
  isFirst: boolean;
  /** Changes when the sender stops and starts again. */
  sessionId: string;
  packetId: number;
  /** Whether it added anything to the codes before it. */
  isUseful: boolean;
  /** How many blocks the data was split into, which is the fewest codes needed. */
  sourceBlocks: number;
  /** Size of the compressed data being sent. */
  payloadBytes: number;
}

/** The transfer being received. */
interface IncomingTransfer {
  checksum: number;
  bytes: number;
  solver: FountainSolver;
}

export interface UniversalFountainScannerProps {
  onBack: () => void;
  onSwitchToGenerator?: () => void;
  dataType: string;
  expectedPacketType: string;
  saveData: (data: unknown) => void | Promise<void>;
  validateData: (data: unknown) => boolean;
  getDataSummary: (data: unknown) => string;
  decompressData?: (compressedData: Uint8Array) => unknown;
  title: string;
  description: string;
  completionMessage: string;
  onComplete?: () => void;
  retryDelay?: number;
  onPacketRead?: (read: FountainPacketRead) => void;
}

export const UniversalFountainScanner = ({
  onBack,
  onSwitchToGenerator,
  dataType,
  expectedPacketType,
  saveData,
  validateData,
  getDataSummary,
  decompressData,
  title,
  description,
  completionMessage,
  onComplete,
  retryDelay = QR_RETRY_DELAY_MS,
  onPacketRead
}: UniversalFountainScannerProps) => {
  const [currentSession, setCurrentSession] = useState<string | null>(null);
  const [isComplete, setIsComplete] = useState(false);
  const [reconstructedData, setReconstructedData] = useState<unknown>(null);
  const [progress, setProgress] = useState({ scanned: 0, percentage: 0 });
  const [compressionDetected, setCompressionDetected] = useState<boolean | null>(null);

  // A ref, because codes can arrive faster than React re-renders.
  const transferRef = useRef<IncomingTransfer | null>(null);

  // STABLE REFS PATTERN: Ensure handleQRScan never changes to prevent Scanner re-init
  const propsRef = useRef({
    expectedPacketType, saveData, validateData,
    completionMessage, getDataSummary, onBack, dataType, decompressData, onComplete, onPacketRead
  });

  // Update props ref on render
  useEffect(() => {
    propsRef.current = {
      expectedPacketType, saveData, validateData,
      completionMessage, getDataSummary, onBack, dataType, decompressData, onComplete, onPacketRead
    };
  }, [expectedPacketType, saveData, validateData, completionMessage, getDataSummary, onBack, dataType, decompressData, onComplete, onPacketRead]);

  const handleQRScan = useCallback(async (result: { rawValue: string; }[]) => {
    // Destructure current props/state from ref (only those used in this callback)
    const {
      expectedPacketType, saveData, validateData, decompressData, onPacketRead
    } = propsRef.current;

    // Don't limit how often this runs. The scanner reports each code once, so ignoring a report
    // wastes that code. `retryDelay` already limits the camera work.

    try {
      const packet = result?.[0] && parseScannedFountainPacket(result[0].rawValue);
      if (!packet) return; // Some other QR code, such as a URL

      if (packet.type !== expectedPacketType) {
        // The fixed id keeps one message on screen while the wrong codes keep playing.
        toast.error("Invalid QR code format", { id: 'qr-wrong-type' });
        return;
      }

      const { k, bytes, checksum, indices, data } = binaryToBlock(toUint8Array(packet.data));

      let transfer = transferRef.current;
      const isFirst = !transfer;
      if (!transfer) {
        transfer = { checksum, bytes, solver: new FountainSolver(k) };
        transferRef.current = transfer;
        setCurrentSession(packet.sessionId);
        toast.info(`Started session: ${packet.sessionId.slice(-8)}`);
      }
      const { solver } = transfer;

      // If the sender stops and sends the same data again, its new codes still count.
      if (checksum !== transfer.checksum || bytes !== transfer.bytes || k !== solver.blockCount) {
        toast.error("These codes are from a different transfer. Select Reset Scanner to receive them.", { id: 'qr-other-transfer' });
        return;
      }
      if (solver.isComplete) return;

      const isUseful = solver.add(indices, data);
      onPacketRead?.({
        isFirst,
        sessionId: packet.sessionId,
        packetId: packet.packetId,
        isUseful,
        sourceBlocks: k,
        payloadBytes: bytes
      });
      setProgress(previous => ({
        scanned: previous.scanned + 1,
        percentage: (solver.usefulCodes / k) * 100
      }));
      if (!solver.isComplete) return;

      let parsedData: unknown;
      try {
        const decodedData = rebuildFountainData(solver, { bytes, checksum });

        // Compressed data starts with the gzip magic bytes 1f 8b
        const isGzipCompressed = decodedData.length > 2 &&
          decodedData[0] === 0x1f &&
          decodedData[1] === 0x8b;
        setCompressionDetected(isGzipCompressed);

        if (isGzipCompressed && decompressData) {
          parsedData = decompressData(decodedData);
        } else {
          const jsonBytes = isGzipCompressed ? pako.ungzip(decodedData) : decodedData;
          parsedData = JSON.parse(new TextDecoder().decode(jsonBytes));
        }
      } catch (error) {
        console.error("Error rebuilding scanned data:", error);
        toast.error("Failed to process reconstructed data. Select Reset Scanner to try again.");
        return;
      }

      if (!validateData(parsedData)) {
        toast.error("Reconstructed data is invalid. Select Reset Scanner to try again.");
        return;
      }

      setReconstructedData(parsedData);
      setIsComplete(true);
      await saveData(parsedData);
    } catch (error) {
      console.error("QR scan error:", error);
      toast.error("Error processing QR code");
    }
  }, []);

  const resetScanner = () => {
    transferRef.current = null;
    setCurrentSession(null);
    setProgress({ scanned: 0, percentage: 0 });
    setIsComplete(false);
    setReconstructedData(null);
    setCompressionDetected(null);
  };

  const handleComplete = () => {
    if (onComplete) {
      onComplete();
    } else {
      toast.success(`${dataType} data loaded successfully!`);
      onBack();
    }
  };

  if (isComplete && reconstructedData) {
    return (
      <div className="h-screen w-full flex flex-col items-center px-4 pt-6 pb-6">
        <div className="flex flex-col gap-4 max-w-md w-full">
          <Button
            onClick={onBack}
            variant="outline"
            size="sm"
            className="self-start"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back
          </Button>

          <Card className="w-full">
            <CardHeader className="text-center">
              <div className="flex items-center justify-center gap-2 mb-2">
                <CheckCircle className="h-8 w-8 text-green-500" />
              </div>
              <CardTitle className="text-green-600">Reconstruction Complete!</CardTitle>
              <CardDescription>
                {completionMessage}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col items-center gap-4">
              <div className="flex items-center gap-2">
                <Badge variant="secondary">
                  {getDataSummary(reconstructedData)}
                </Badge>
                <Badge variant="outline">
                  {progress.scanned} codes scanned
                </Badge>
              </div>

              <div className="w-full space-y-2">
                <Button
                  onClick={handleComplete}
                  className="w-full"
                >
                  Continue to App
                </Button>

                <Button
                  onClick={resetScanner}
                  variant="outline"
                  className="w-full"
                >
                  Scan More Data
                </Button>
              </div>
            </CardContent>
          </Card>

          <div className="text-xs text-muted-foreground text-start space-y-1">
            <p>• Data saved to local storage</p>
            <p>• Ready to use throughout the app</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full flex flex-col items-center gap-6 px-4 pt-16 pb-6">
      <div className="flex flex-col items-center gap-4 max-w-md w-full">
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
          {onSwitchToGenerator && (
            <Button
              onClick={onSwitchToGenerator}
              variant="outline"
              size="sm"
            >
              Switch to Generator
            </Button>
          )}
        </div>

        {/* Scanning Instructions */}
        <Alert>
          <AlertTitle className="col-span-2">📱 Scanning Instructions</AlertTitle>
          <AlertDescription className="col-span-2">
            Hold the camera on the changing QR codes. It finishes by itself once enough codes are scanned, in any order.
          </AlertDescription>
        </Alert>

        <Card className="w-full">
          <CardHeader className="text-center">
            <CardTitle>{title}</CardTitle>
            <CardDescription>
              {description}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col items-center gap-4">
            {currentSession && (
              <div className="flex items-center gap-2 flex-wrap justify-center">
                <Badge variant="secondary">
                  Session: ...{currentSession.slice(-8)}
                </Badge>
                <Badge variant="outline">
                  {progress.scanned} codes
                </Badge>
                <Badge variant="outline">
                  {progress.percentage.toFixed(1)}%
                </Badge>
                {compressionDetected === true && (
                  <Badge variant="default" className="bg-green-600">
                    🗜️ Compressed
                  </Badge>
                )}
                {compressionDetected === false && (
                  <Badge variant="outline">
                    📄 Standard
                  </Badge>
                )}
              </div>
            )}

            <div className="w-full h-64 md:h-80 overflow-hidden rounded-lg">
              <Scanner
                components={SCANNER_COMPONENTS}
                formats={SCANNER_FORMATS}
                retryDelay={retryDelay}
                scanDelay={0}
                styles={SCANNER_STYLES}
                onScan={handleQRScan}
                onError={() =>
                  toast.error("QR Scanner Error")
                }
              />
            </div>

            {progress.scanned > 0 && (
              <div className="w-full">
                <div className="flex justify-between text-sm mb-1">
                  <span>Progress</span>
                  <span>{progress.percentage.toFixed(1)}%</span>
                </div>
                <Progress
                  value={Math.min(progress.percentage, 100)}
                  className="w-full"
                />

                <p className="mt-2 text-xs text-muted-foreground">
                  Keep scanning. Any new code helps, so it doesn't matter if some are missed.
                </p>
              </div>
            )}

            <div className="flex gap-2 w-full flex-wrap">
              {currentSession && (
                <Button
                  onClick={resetScanner}
                  variant="outline"
                  className="flex-1 min-w-0"
                >
                  Reset Scanner
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
