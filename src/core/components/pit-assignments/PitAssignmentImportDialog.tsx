import { toast } from 'sonner';
import { ScoutSelectorContent } from '@/core/components/dashboard/ScoutSelectorContent';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/core/components/ui/alert-dialog';
import { Button } from '@/core/components/ui/button';
import { useScout } from '@/core/contexts/ScoutContext';
import type { PendingPitAssignmentImport } from '@/core/hooks/usePitAssignmentImport';
import {
  normalizeScoutName,
  type PitAssignmentImportStrategy,
  type PitAssignmentTransferPayload,
} from '@/core/lib/pitAssignmentTransfer';

interface PitAssignmentImportDialogProps {
  pending: PendingPitAssignmentImport | null;
  onScoutChosen: (payload: PitAssignmentTransferPayload) => void;
  onStrategyChosen: (
    payload: PitAssignmentTransferPayload,
    strategy: PitAssignmentImportStrategy
  ) => void;
}

/**
 * Lists this device's scouts plus the scouts named in the assignments. Picking a listed name
 * avoids typing one that doesn't match the lead's spelling.
 */
const listSelectableScouts = (
  localScouts: string[],
  payload: PitAssignmentTransferPayload
): string[] => {
  const byNormalizedName = new Map<string, string>();
  [...localScouts, ...payload.assignments.map(assignment => assignment.scoutName)].forEach(name => {
    const normalizedName = normalizeScoutName(name);
    if (normalizedName && !byNormalizedName.has(normalizedName)) {
      byNormalizedName.set(normalizedName, name);
    }
  });
  return Array.from(byNormalizedName.values()).sort((a, b) => a.localeCompare(b));
};

/**
 * Asks who is scouting, or how to handle existing assignments.
 * Only the buttons close it, so a stray tap can't discard the received assignments.
 */
export function PitAssignmentImportDialog({
  pending,
  onScoutChosen,
  onStrategyChosen,
}: PitAssignmentImportDialogProps) {
  const { currentScout, scoutsList, addScout, removeScout } = useScout();

  if (!pending) return null;

  const { payload, question } = pending;
  const cancelButton = (
    <Button
      variant="outline"
      className="p-2"
      onClick={() => onStrategyChosen(payload, 'cancel')}
    >
      Cancel
    </Button>
  );

  const handleScoutSelect = async (name: string) => {
    try {
      await addScout(name);
      onScoutChosen(payload);
    } catch {
      toast.error('Could not select that scout. Try again.');
    }
  };

  return (
    <AlertDialog open>
      <AlertDialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-lg">
        {question === 'choose-scout' ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>Who is scouting?</AlertDialogTitle>
              <AlertDialogDescription>
                Choose your name to import the pit assignments for {payload.eventKey}.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <ScoutSelectorContent
              currentScout={currentScout}
              scoutsList={listSelectableScouts(scoutsList, payload)}
              onScoutSelect={handleScoutSelect}
              onScoutRemove={removeScout}
            />
            <AlertDialogFooter>{cancelButton}</AlertDialogFooter>
          </>
        ) : (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>Pit Assignments Already Exist</AlertDialogTitle>
              <AlertDialogDescription>
                You already have pit assignments for {payload.eventKey}. Replace them with the new
                ones, or merge to also keep teams that aren&apos;t in the new list.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="flex-col gap-2 sm:flex-row sm:justify-end">
              <Button className="p-2" onClick={() => onStrategyChosen(payload, 'replace')}>
                Replace
              </Button>
              <Button
                variant="secondary"
                className="p-2"
                onClick={() => onStrategyChosen(payload, 'merge')}
              >
                Merge
              </Button>
              {cancelButton}
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
