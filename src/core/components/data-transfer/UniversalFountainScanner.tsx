/**
 * Universal QR Fountain Code Scanner
 * Framework component - game-agnostic
 * 
 * Scans QR codes and reconstructs data using fountain codes (see fountainSolver.ts).
 * The codes say what kind of data they hold, so the user never has to choose.
 */

import { useState, useRef, useCallback, useEffect, type ComponentProps } from "react";
import { Scanner } from "@yudiel/react-qr-scanner";
import { Button } from "@/core/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/core/components/ui/card";
import { Badge } from "@/core/components/ui/badge";
import { Progress } from "@/core/components/ui/progress";
import { toast } from "sonner";
import { binaryToBlock } from "luby-transform";
import { toUint8Array } from "js-base64";
import { CheckCircle } from "lucide-react";
import * as pako from 'pako';
import { haptics } from "@/core/lib/haptics";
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
  video: { width: "100%", height: "100%", objectFit: "cover" }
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

/** A kind of data the scanner can receive. */
export interface ReceivableData {
  /** The sender puts this in every code: "{dataType}_fountain_packet". */
  packetType: string;
  title: string;
  completionMessage: string;
  validateData: (data: unknown) => boolean;
  /** Returns false if the user decided not to save it, which leaves the scanner. */
  saveData: (data: unknown) => void | boolean | Promise<void | boolean>;
  getDataSummary: (data: unknown) => string;
  decompressData?: (compressedData: Uint8Array) => unknown;
}

/** The transfer being received. */
interface IncomingTransfer {
  packetType: string;
  checksum: number;
  bytes: number;
  solver: FountainSolver;
  startedAt: number;
}

export interface UniversalFountainScannerProps {
  onBack: () => void;
  onSwitchToGenerator?: () => void;
  /** Everything this scanner can receive. The codes say which one they are. */
  accepts: ReceivableData[];
  onComplete?: () => void;
  retryDelay?: number;
  onPacketRead?: (read: FountainPacketRead) => void;
}

/** Works out the time left from the speed so far. Needs a second of scanning to be useful. */
function estimateSecondsLeft({ solver, startedAt }: IncomingTransfer, now: number): number | null {
  const elapsedMs = now - startedAt;
  const codesSinceStart = solver.usefulCodes - 1;
  if (elapsedMs < 1000 || codesSinceStart < 1) return null;
  const msPerCode = elapsedMs / codesSinceStart;
  return Math.ceil(((solver.blockCount - solver.usefulCodes) * msPerCode) / 1000);
}

export const UniversalFountainScanner = ({
  onBack,
  onSwitchToGenerator,
  accepts,
  onComplete,
  retryDelay = QR_RETRY_DELAY_MS,
  onPacketRead
}: UniversalFountainScannerProps) => {
  const [status, setStatus] = useState<'waiting' | 'scanning' | 'saving' | 'failed' | 'received'>('waiting');
  const [packetType, setPacketType] = useState<string | null>(null);
  const [receivedData, setReceivedData] = useState<unknown>(null);
  const [progress, setProgress] = useState<{ percentage: number; secondsLeft: number | null }>({
    percentage: 0,
    secondsLeft: null
  });

  // A ref, because codes can arrive faster than React re-renders.
  const transferRef = useRef<IncomingTransfer | null>(null);

  // STABLE REFS PATTERN: Ensure handleQRScan never changes to prevent Scanner re-init
  const propsRef = useRef({ accepts, onPacketRead, onBack });

  // Update props ref on render
  useEffect(() => {
    propsRef.current = { accepts, onPacketRead, onBack };
  }, [accepts, onPacketRead, onBack]);

  const handleQRScan = useCallback(async (result: { rawValue: string; }[]) => {
    const { accepts, onPacketRead } = propsRef.current;

    // Don't limit how often this runs. The scanner reports each code once, so ignoring a report
    // wastes that code. `retryDelay` already limits the camera work.

    try {
      const packet = result?.[0] && parseScannedFountainPacket(result[0].rawValue);
      if (!packet) return; // Some other QR code, such as a URL

      const dataKind = accepts.find(kind => kind.packetType === packet.type);
      if (!dataKind) {
        // The fixed id keeps one message on screen while the wrong codes keep playing.
        toast.error("This page can't receive that kind of data.", { id: 'qr-wrong-type' });
        return;
      }

      const { k, bytes, checksum, indices, data } = binaryToBlock(toUint8Array(packet.data));

      const now = performance.now();
      let transfer = transferRef.current;
      const isFirst = !transfer;
      if (!transfer) {
        transfer = { packetType: packet.type, checksum, bytes, solver: new FountainSolver(k), startedAt: now };
        transferRef.current = transfer;
        setPacketType(packet.type);
        setStatus('scanning');
      }
      const { solver } = transfer;

      // If the sender stops and sends the same data again, its new codes still count.
      if (
        packet.type !== transfer.packetType ||
        checksum !== transfer.checksum ||
        bytes !== transfer.bytes ||
        k !== solver.blockCount
      ) {
        toast.error("These codes are from a different transfer. Select Start Over to receive them.", { id: 'qr-other-transfer' });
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
      setProgress({
        percentage: (solver.usefulCodes / k) * 100,
        secondsLeft: estimateSecondsLeft(transfer, now)
      });
      if (!solver.isComplete) return;

      setStatus('saving');
      try {
        const receivedBytes = rebuildFountainData(solver, { bytes, checksum });

        // Compressed data starts with the gzip magic bytes 1f 8b
        const isCompressed = receivedBytes[0] === 0x1f && receivedBytes[1] === 0x8b;
        let receivedData: unknown;
        if (isCompressed && dataKind.decompressData) {
          receivedData = dataKind.decompressData(receivedBytes);
        } else {
          const jsonBytes = isCompressed ? pako.ungzip(receivedBytes) : receivedBytes;
          receivedData = JSON.parse(new TextDecoder().decode(jsonBytes));
        }
        if (!dataKind.validateData(receivedData)) throw new Error('The received data is not valid');

        if ((await dataKind.saveData(receivedData)) === false) {
          // The camera would otherwise read the same codes and ask again.
          propsRef.current.onBack();
          return;
        }
        // The user may have started over while it was saving.
        if (transferRef.current !== transfer) return;
        setReceivedData(receivedData);
        setStatus('received');
        haptics.success();
      } catch (error) {
        console.error("Error saving scanned data:", error);
        if (transferRef.current === transfer) setStatus('failed');
      }
    } catch (error) {
      console.error("QR scan error:", error);
      toast.error("That code couldn't be read.", { id: 'qr-unreadable' });
    }
  }, []);

  const startOver = () => {
    transferRef.current = null;
    setPacketType(null);
    setStatus('waiting');
    setProgress({ percentage: 0, secondsLeft: null });
    setReceivedData(null);
  };

  const dataKind = accepts.find(kind => kind.packetType === packetType);

  if (status === 'received' && dataKind) {
    return (
      <div className="min-h-screen w-full flex flex-col items-center px-4 pt-16 pb-32">
        <Card className="max-w-md w-full">
          <CardHeader className="text-center">
            <CheckCircle className="h-16 w-16 mx-auto text-green-500" />
            <CardTitle className="text-2xl">Received</CardTitle>
            <CardDescription>{dataKind.completionMessage}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col items-center gap-4">
            <Badge variant="secondary">{dataKind.getDataSummary(receivedData)}</Badge>
            <Button onClick={onComplete ?? onBack} className="w-full h-12">
              Done
            </Button>
            <Button onClick={startOver} variant="outline" className="w-full">
              Scan Another
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full flex flex-col items-center px-4 pt-4 pb-32">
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
              Send Instead
            </Button>
          )}
        </div>

        {/* Camera - square like the QR code, and short enough to leave room for the progress */}
        <div className="w-full max-w-[max(16rem,calc(100dvh-19rem))] aspect-square overflow-hidden rounded-lg bg-muted">
          <Scanner
            components={SCANNER_COMPONENTS}
            formats={SCANNER_FORMATS}
            retryDelay={retryDelay}
            scanDelay={0}
            styles={SCANNER_STYLES}
            onScan={handleQRScan}
            onError={() =>
              toast.error("The camera isn't working. Check that this app is allowed to use it.", { id: 'qr-camera' })
            }
          />
        </div>

        {status === 'waiting' ? (
          <p className="text-center text-muted-foreground">
            Point the camera at the QR code on the other device.
          </p>
        ) : (
          <div className="w-full space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-medium">{dataKind?.title}</span>
              <span className="text-2xl font-bold">{Math.floor(progress.percentage)}%</span>
            </div>
            <Progress value={progress.percentage} className="w-full h-4" />
            <p className={`text-sm ${status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`} role="status">
              {status === 'failed' && "The data couldn't be saved. Select Start Over to try again."}
              {status === 'saving' && 'Saving...'}
              {status === 'scanning' && (progress.secondsLeft === null
                ? 'Keep the camera on the QR code.'
                : `About ${progress.secondsLeft}s left. It's fine to miss some codes.`)}
            </p>
            <Button onClick={startOver} variant="outline" className="w-full">
              Start Over
            </Button>
          </div>
        )}
      </div>
    </div>
  );
};
