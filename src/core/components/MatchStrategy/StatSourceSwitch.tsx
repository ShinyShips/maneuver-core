import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/core/components/ui/dropdown-menu';
import type { OutsideSource } from '@/core/hooks/useStatSources';
import { STAT_SOURCES, type StatSource } from '@/core/types/match-strategy';
import { ChevronDown } from 'lucide-react';

interface StatSourceSwitchProps {
  /** The ones the season shows. */
  sources: StatSource[];
  source: StatSource;
  outside: Partial<Record<StatSource, OutsideSource>>;
  isAvailable: (source: StatSource) => boolean;
  onChange: (source: StatSource) => void;
}

function describeAge(fetchedAt: number): string {
  const date = new Date(fetchedAt);
  const isToday = date.toDateString() === new Date().toDateString();
  return isToday
    ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/** Chooses where the numbers for all six teams come from. */
export function StatSourceSwitch({
  sources,
  source,
  outside,
  isAvailable,
  onChange,
}: StatSourceSwitchProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Stats from ${STAT_SOURCES[source]}`}
        className="flex h-10 items-center gap-1 rounded-md border bg-background px-3 text-sm font-semibold hover:bg-accent"
      >
        {STAT_SOURCES[source]}
        <ChevronDown className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center">
        <DropdownMenuRadioGroup value={source} onValueChange={next => onChange(next as StatSource)}>
          {sources.map(id => {
            const fetchedAt = outside[id]?.fetchedAt;
            return (
              <DropdownMenuRadioItem
                key={id}
                value={id}
                disabled={!isAvailable(id)}
                className="min-h-11"
              >
                {STAT_SOURCES[id]}
                <span className="ml-auto pl-4 text-xs text-muted-foreground">
                  {!isAvailable(id)
                    ? 'No data yet'
                    : fetchedAt
                      ? `Updated ${describeAge(fetchedAt)}`
                      : 'Our own data'}
                </span>
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
