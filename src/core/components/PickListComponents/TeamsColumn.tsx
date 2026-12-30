import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import { ordinal } from '@/core/lib/allianceBoard';
import { shownStat, type EventTeam } from '@/core/lib/teamSort';
import { cn } from '@/core/lib/utils';
import type { PickList } from '@/core/lib/pickListStorage';
import { Check, ChevronDown } from 'lucide-react';

interface TeamsColumnProps {
  /** After searching, sorting and filtering. */
  teams: EventTeam[];
  total: number;
  search: string;
  onSearch: (search: string) => void;
  sortBy: string;
  /** Filters in use, which are on the same panel as the sorting. */
  filterCount: number;
  onSort: () => void;
  /** The list that Add adds to. */
  list: PickList;
  myTeam: number | null;
  /** Under the number, such as "Do not pick". */
  describe: (team: number) => string;
  onOpen: (team: number) => void;
  onAdd: (team: number) => void;
}

/** Every team at the event, for adding to a list. A tap shows a team, and Add adds it. */
export function TeamsColumn(props: TeamsColumnProps) {
  const { teams, total, search, sortBy, filterCount, list, myTeam } = props;
  const stat = shownStat(sortBy);

  return (
    <section
      aria-label="Available Teams"
      className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-2"
    >
      <div className="flex shrink-0 gap-2">
        <Input
          aria-label="Search teams"
          inputMode="numeric"
          autoComplete="off"
          placeholder="Search teams..."
          className="h-11 flex-1 text-base md:text-base"
          value={search}
          onChange={event => props.onSearch(event.target.value.replace(/\D/g, '').slice(0, 5))}
        />
        <Button
          variant="secondary"
          className="h-11 max-w-1/2 min-w-0 px-3 font-semibold"
          onClick={props.onSort}
        >
          <span className="truncate">Sort: {sortBy === 'teamNumber' ? 'Number' : stat.label}</span>
          {filterCount > 0 && (
            <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
              {filterCount}
              <span className="sr-only"> filters</span>
            </span>
          )}
          <ChevronDown aria-hidden />
        </Button>
      </div>
      <div className="flex shrink-0 items-end pr-23 pl-3.5 text-[13px] leading-tight text-muted-foreground">
        <span role="status" className="flex-1">
          {teams.length} of {total} teams
        </span>
        <span className="hidden w-20 text-center @md:block">Breakdowns</span>
        <span className="w-20 text-center">{stat.label}</span>
      </div>
      <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto [scrollbar-width:none]">
        {teams.map(({ team, stats }) => {
          const place = list.teams.indexOf(team);
          const text = props.describe(team);
          return (
            <li
              key={team}
              className="flex h-13 shrink-0 items-center rounded-lg bg-muted dark:bg-card"
            >
              <button
                type="button"
                aria-label={`Team ${team}`}
                className="flex h-full min-w-0 flex-1 items-center rounded-lg pl-3.5 text-left focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
                onClick={() => props.onOpen(team)}
              >
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block text-xl leading-tight font-bold">{team}</span>
                  {text && (
                    <span className="block truncate text-[13px] leading-tight text-muted-foreground">
                      {text}
                    </span>
                  )}
                </span>
                <span className="hidden w-20 shrink-0 text-center tabular-nums @md:block">
                  {stats ? (stats.brokeDownCount ?? 0) : '—'}
                </span>
                <span className="w-20 shrink-0 text-center tabular-nums">{stat.read(stats)}</span>
              </button>
              <span className="flex w-23 shrink-0 justify-end pr-1.5">
                {place >= 0 ? (
                  <span className="flex w-20 items-center justify-center gap-1 text-[15px]">
                    <Check aria-hidden className="size-4" />
                    <span className="sr-only">On {list.name},</span> {ordinal(place + 1)}
                  </span>
                ) : (
                  team !== myTeam && (
                    <Button
                      variant="secondary"
                      aria-label={`Add team ${team} to ${list.name}`}
                      className={cn('h-10 w-20 text-base font-bold', 'not-dark:bg-background')}
                      onClick={() => props.onAdd(team)}
                    >
                      Add
                    </Button>
                  )
                )}
              </span>
            </li>
          );
        })}
        {teams.length === 0 && (
          <li className="p-2 text-sm text-muted-foreground">
            {total === 0
              ? 'No teams yet. Scout a match, or load the event’s schedule.'
              : 'No teams match. Try another number, or check the filters under Sort.'}
          </li>
        )}
      </ul>
    </section>
  );
}
