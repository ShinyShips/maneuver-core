import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/core/components/ui/alert-dialog';
import { Button } from '@/core/components/ui/button';

interface NoShowButtonProps {
  /** Submits the match. Called only after the scout confirms. */
  onConfirm: () => Promise<unknown>;
  className?: string;
}

/** For a robot that never appears for its match. */
export function NoShowButton({ onConfirm, className }: NoShowButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="destructive" onClick={() => setOpen(true)} className={className}>
        No Show
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm No Show</AlertDialogTitle>
            <AlertDialogDescription>
              This will immediately submit a no-show entry for this match and advance to the next
              match.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="p-2">Cancel</AlertDialogCancel>
            <AlertDialogAction className="p-2" onClick={() => void onConfirm()}>
              Confirm No Show
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
