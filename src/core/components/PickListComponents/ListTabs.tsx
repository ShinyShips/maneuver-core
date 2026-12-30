import { Button } from '@/core/components/ui/button';
import type { PickList } from '@/core/lib/pickListStorage';
import { Plus } from 'lucide-react';
import { useEffect, useRef } from 'react';

interface ListTabsProps {
  lists: PickList[];
  selectedId: string;
  onSelect: (id: string) => void;
  /** Leave this out where lists aren't managed. */
  onNew?: () => void;
}

/** Chooses a list. A team with one list only sees its name. */
export function ListTabs({ lists, selectedId, onSelect, onNew }: ListTabsProps) {
  const group = useRef<HTMLDivElement>(null);
  // More lists than fit scroll sideways, and the chosen one has to be in view.
  useEffect(() => {
    const tab = group.current?.querySelector<HTMLElement>('[aria-pressed=true]');
    if (group.current && tab)
      group.current.scrollLeft = tab.offsetLeft - (group.current.clientWidth - tab.offsetWidth) / 2;
  }, [selectedId, lists.length]);

  return (
    <div className="flex shrink-0 items-center gap-2">
      {lists.length === 1 ? (
        <h2 className="min-w-0 flex-1 truncate pl-2 text-lg font-bold">
          {lists[0]!.name}{' '}
          <span className="font-normal text-muted-foreground">{lists[0]!.teams.length}</span>
        </h2>
      ) : (
        <div
          ref={group}
          role="group"
          aria-label="Lists"
          // The padding leaves room for focus rings, which scrolling would cut off.
          className="relative -m-1 flex min-w-0 flex-1 gap-2 overflow-x-auto p-1 [scrollbar-width:none]"
        >
          {lists.map(({ id, name, teams }) => (
            <Button
              key={id}
              variant={id === selectedId ? 'default' : 'secondary'}
              aria-pressed={id === selectedId}
              className="h-11 flex-auto px-3.5 font-bold"
              onClick={() => onSelect(id)}
            >
              {name} <span className="font-normal">{teams.length}</span>
            </Button>
          ))}
        </div>
      )}
      {onNew && (
        <Button
          variant="secondary"
          className="size-11 shrink-0"
          aria-label="New list"
          onClick={onNew}
        >
          <Plus className="size-5" />
        </Button>
      )}
    </div>
  );
}
