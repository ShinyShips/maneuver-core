import { Badge } from '@/core/components/ui/badge';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/core/components/ui/sheet';
import type { FieldMapConfig, PathWaypoint } from './types';

interface ActionLogProps {
  config: FieldMapConfig;
  actions: PathWaypoint[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Everything recorded so far, newest first. */
export function ActionLog({ config, actions, open, onOpenChange }: ActionLogProps) {
  const describe = ({ type, element, startPosition }: PathWaypoint) =>
    type === 'start'
      ? `Start: ${config.startPoints.find(({ position }) => position === startPosition)?.label ?? ''}`
      : (config.actions[type]?.label ?? config.elements[element ?? '']?.label ?? type);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-75 sm:w-100">
        <SheetHeader>
          <SheetTitle>History</SheetTitle>
          <SheetDescription>
            {actions.length ? 'Newest first.' : 'No actions recorded yet.'}
          </SheetDescription>
        </SheetHeader>
        <ol className="space-y-2 overflow-y-auto px-4 pb-4">
          {[...actions].reverse().map((action, index) => (
            <li key={action.id} className="flex items-center gap-2 rounded-lg border p-3 text-sm">
              <Badge variant="outline">#{actions.length - index}</Badge>
              <span className="font-semibold">{describe(action)}</span>
              {(action.label || action.amount) && (
                <Badge variant="secondary">{action.label ?? action.amount}</Badge>
              )}
              <time className="ml-auto text-xs text-muted-foreground">
                {new Date(action.timestamp).toLocaleTimeString()}
              </time>
            </li>
          ))}
        </ol>
      </SheetContent>
    </Sheet>
  );
}
