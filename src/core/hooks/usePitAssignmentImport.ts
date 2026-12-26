import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import {
  hasPitAssignmentImportConflict,
  importPitAssignmentsPayload,
  loadPitAssignmentsForEvent,
  normalizeScoutName,
  type PitAssignmentImportStrategy,
  type PitAssignmentTransferPayload,
} from '@/core/lib/pitAssignmentTransfer';

/** What the scout still has to answer before the assignments can be saved. */
export type PitAssignmentImportQuestion = 'choose-scout' | 'choose-strategy';

export interface PendingPitAssignmentImport {
  payload: PitAssignmentTransferPayload;
  question: PitAssignmentImportQuestion;
}

const getCurrentScoutName = (): string => (localStorage.getItem('currentScout') || '').trim();

/**
 * Imports received pit assignments, pausing when the scout has to answer something first.
 * The received data stays in `pending` until the scout finishes or cancels.
 */
export function usePitAssignmentImport({ onImported }: { onImported: () => void }) {
  const [pending, setPending] = useState<PendingPitAssignmentImport | null>(null);

  const finishImport = useCallback(
    (payload: PitAssignmentTransferPayload, strategy: PitAssignmentImportStrategy) => {
      const scoutName = getCurrentScoutName();

      try {
        const result = importPitAssignmentsPayload(payload, scoutName, strategy);
        setPending(null);

        if (result.strategy === 'cancel') {
          toast.info('Pit assignments were not imported');
          return;
        }

        const hasOwnTeams = loadPitAssignmentsForEvent(payload.eventKey).some(
          assignment => normalizeScoutName(assignment.scoutName) === normalizeScoutName(scoutName)
        );
        const count = `${result.importedCount} pit assignment${result.importedCount === 1 ? '' : 's'}`;
        toast.success(
          hasOwnTeams
            ? `${scoutName} has ${count} for ${payload.eventKey}`
            : `No teams are assigned to ${scoutName}. Showing all ${count}.`
        );
        onImported();
      } catch (error) {
        console.error('Failed to import pit assignments:', error);
        toast.error('Could not save the pit assignments. Try again.');
      }
    },
    [onImported]
  );

  /** Call with newly received data, and again once a scout has been chosen. */
  const startImport = useCallback(
    (payload: PitAssignmentTransferPayload) => {
      if (!getCurrentScoutName()) {
        setPending({ payload, question: 'choose-scout' });
      } else if (hasPitAssignmentImportConflict(payload)) {
        setPending({ payload, question: 'choose-strategy' });
      } else {
        finishImport(payload, 'replace');
      }
    },
    [finishImport]
  );

  return { pending, startImport, finishImport };
}
