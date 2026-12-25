import { useCallback, useRef, useState } from 'react';
import { Scanner } from '@yudiel/react-qr-scanner';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';

export interface JoinArtifactScannerProps {
  disabled?: boolean;
  onArtifactScanned: (rawArtifact: string) => void;
}

export function JoinArtifactScanner({
  disabled = false,
  onArtifactScanned,
}: JoinArtifactScannerProps) {
  const lastArtifactRef = useRef<string | null>(null);
  const [scannerError, setScannerError] = useState<string | null>(null);

  const handleScan = useCallback(
    (results: { rawValue: string }[]) => {
      const rawArtifact = results[0]?.rawValue.trim();

      if (!rawArtifact || rawArtifact === lastArtifactRef.current) {
        return;
      }

      lastArtifactRef.current = rawArtifact;
      setScannerError(null);
      onArtifactScanned(rawArtifact);
    },
    [onArtifactScanned]
  );

  if (disabled) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="h-64 w-full overflow-hidden rounded-md border border-border md:h-80">
        <Scanner
          components={{ finder: false }}
          scanDelay={100}
          styles={{
            video: {
              width: '100%',
              height: '100%',
              objectFit: 'cover',
            },
          }}
          onScan={handleScan}
          onError={() =>
            setScannerError(
              'Allow camera access in your browser, or open the invite file or paste the invite below.'
            )
          }
        />
      </div>
      {scannerError && (
        <Alert variant="destructive">
          <AlertTitle>Can’t use the camera</AlertTitle>
          <AlertDescription>{scannerError}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
