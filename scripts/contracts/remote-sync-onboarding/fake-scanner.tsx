let scanListener: ((results: { rawValue: string }[]) => void) | undefined;

export function Scanner({ onScan }: { onScan: (results: { rawValue: string }[]) => void }): null {
  scanListener = onScan;
  return null;
}

export function __emitJoinArtifactScan(rawValue: string): void {
  if (!scanListener) {
    throw new Error('Join artifact scanner has not been rendered.');
  }
  scanListener([{ rawValue }]);
}
