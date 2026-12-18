import type { ReactElement } from 'react';

let queuedArtifact = '';

export function __queueJoinArtifactScan(rawArtifact: string): void {
  queuedArtifact = rawArtifact;
}

export function Scanner({
  onScan,
}: {
  onScan(results: Array<{ rawValue: string }>): void;
}): ReactElement {
  return (
    <button type="button" onClick={() => onScan([{ rawValue: queuedArtifact }])}>
      Scan queued join artifact
    </button>
  );
}
