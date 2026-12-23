import type { CanonicalDocumentType } from './types';
interface CanonicalCleanupTarget {
  documentType: CanonicalDocumentType;
  documentId: string;
}
export function parseCanonicalCleanupTargets(value: string): CanonicalCleanupTarget[] {
  const targets = value
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const separator = line.indexOf('|');
      const documentType = line.slice(0, separator).trim();
      const documentId = line.slice(separator + 1).trim();
      if (separator <= 0 || !isCanonicalDocumentType(documentType) || !documentId) {
        throw new Error(
          `Unknown record "${line}". Use match-scouting-entry, pit-scouting-entry, or scout-profile followed by |document-id.`
        );
      }
      return { documentType, documentId };
    });
  if (targets.length === 0) throw new Error('Enter at least one record to delete.');
  return targets;
}

function isCanonicalDocumentType(value: string): value is CanonicalCleanupTarget['documentType'] {
  return (
    value === 'match-scouting-entry' || value === 'pit-scouting-entry' || value === 'scout-profile'
  );
}

export interface CleanupProgress {
  completed: number;
  total: number;
}

// Each Firestore transaction publishes its own audit event. Stop at the first
// failure so only confirmed transactions leave the selection.
export async function deleteInBatches(
  targets: CanonicalCleanupTarget[],
  remove: (batch: CanonicalCleanupTarget[]) => Promise<unknown>,
  report: (progress: CleanupProgress, remaining: string) => void
) {
  const total = targets.length;
  const keys = targets.map(target => target.documentType + '|' + target.documentId);
  const batchSize = 5;
  let completed = 0;
  report({ completed, total }, keys.join('\n'));
  while (completed < total) {
    const batch = targets.slice(completed, completed + batchSize);
    try {
      await remove(batch);
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Check your connection.';
      throw new Error(
        'Confirmed deletion of ' +
          completed +
          ' of ' +
          total +
          ' records. Review the remaining selection before retrying. ' +
          detail
      );
    }
    completed += batch.length;
    report({ completed, total }, keys.slice(completed).join('\n'));
  }
}
