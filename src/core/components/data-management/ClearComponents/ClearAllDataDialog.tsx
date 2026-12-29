import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/core/components/ui/dialog";
import { Button } from "@/core/components/ui/button";
import { AlertTriangle } from "lucide-react";
import type { DataStats } from "@/core/hooks/useDataStats";

interface ClearAllDataDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  stats: DataStats;
}

export const ClearAllDataDialog = ({
  open,
  onOpenChange,
  onConfirm,
  stats,
}: ClearAllDataDialogProps) => {
  const handleConfirm = () => {
    onOpenChange(false);
    onConfirm();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-red-500" />
            Clear All Data - Complete Reset
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-3">
              <p className="font-medium text-foreground">
                This will permanently delete ALL data from this device:
              </p>
              <ul className="text-sm space-y-1 ml-4">
                <li>• {stats.scoutingDataCount} scouting entries</li>
                <li>• {stats.pitScoutingDataCount} pit scouting entries</li>
                <li>• {stats.scoutGameDataCount} scout profile entries</li>
                <li>• {stats.apiDataCount} API data items</li>
                <li>• {stats.matchDataCount} match schedule entries</li>
                <li>• Pick lists and alliances for {stats.pickListEvents.length} {stats.pickListEvents.length === 1 ? "event" : "events"}</li>
                {stats.hasMatchPlan && <li>• The match plan</li>}
                <li>• All settings and preferences</li>
                <li>• All cached data</li>
              </ul>
              <p className="text-sm text-red-600 font-medium">
                ⚠️ This action cannot be undone. Make sure you have backed up any important data.
              </p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} className="p-4">
            Cancel
          </Button>
          <Button 
            variant="destructive"
            onClick={handleConfirm}
            className="text-white p-4"
          >
            🗑️ Clear Everything
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
