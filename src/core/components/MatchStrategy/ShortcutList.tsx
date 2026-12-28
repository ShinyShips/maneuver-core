import { Button } from '@/core/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/core/components/ui/popover';
import { Keyboard } from 'lucide-react';

const SHORTCUTS = [
  ['Draw, Erase', 'D, E'],
  ['Undo', 'Ctrl Z'],
  ['Go to phase', '1, 2, 3'],
  ['Next phase in full screen', '← →'],
  ['Turn field around', 'R'],
  ['Full screen', 'F, Esc'],
  ['Move selected robot', 'Arrows'],
  ['Turn selected robot', '[ ]'],
  ['Save All', 'Ctrl S'],
];

/** Only for devices with a mouse, which usually have a keyboard too. */
export function ShortcutList() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" className="ml-auto hidden lg:pointer-fine:inline-flex">
          <Keyboard /> Shortcuts
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end">
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
          {SHORTCUTS.map(([label, keys]) => (
            <div key={label} className="contents">
              <dt>{label}</dt>
              <dd className="text-right text-muted-foreground">{keys}</dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}
