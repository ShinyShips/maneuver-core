import { count, ordinal, type AvailableTeam, type Need } from '@/core/lib/allianceBoard';
import { statText, type PickListStat } from '@/core/lib/pickListStats';
import { cn } from '@/core/lib/utils';
import { ChevronDown, Plus } from 'lucide-react';
import type { MouseEvent } from 'react';

interface AvailableColumnProps {
  teams: AvailableTeam[];
  need: Need;
  mainStat: PickListStat | undefined;
  notes: Record<number, string>;
  myTeam: number | null;
  /** It's the user's turn, so main list teams stand out. */
  isMyTurn: boolean;
  /** Such as "to Alliance 2", for screen readers. */
  destination: string;
  /** Whether the spot that is waiting can take this team. */
  canAdd: (team: number) => boolean;
  onAdd: (team: number, event: MouseEvent) => void;
  onOpen: (team: number) => void;
  onChooseNeed: () => void;
  onOptions: () => void;
}

/** The teams still available, in the order that suits the need. A tap shows one, and + adds it. */
export function AvailableColumn(props: AvailableColumnProps) {
  const { teams, need, mainStat, notes, myTeam, isMyTurn, destination } = props;
  const stat = need.stat ?? mainStat;
  const mainLeft = teams.filter(({ group }) => group === 'main').length;

  const describe = ({ team, stats, group, rank, captainOf }: AvailableTeam) => {
    if (group === 'declined') return 'Declined';
    if (group === 'doNotPick') return 'Do not pick';
    if (team === myTeam) return 'Your team';
    if (captainOf) return `Captain of ${captainOf}`;
    return group === 'main' ? `Primary ${ordinal(rank!)}` : { stats };
  };

  return (
    <section aria-label="Available Teams" className="flex min-h-0 min-w-0 flex-col">
      <div className="mb-2 flex h-11 shrink-0 items-center">
        <button
          type="button"
          className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-lg pl-2 text-left focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          onClick={props.onChooseNeed}
        >
          <span className="min-w-0">
            <span className="line-clamp-2 text-[15px] leading-tight font-bold">
              Need: {need.name}
            </span>
            <span className="block text-[13px] leading-tight whitespace-nowrap text-muted-foreground">
              Primary: {mainLeft} left
            </span>
          </span>
          <ChevronDown aria-hidden className="size-4 shrink-0" />
        </button>
        <span className="hidden w-[72px] shrink-0 text-center text-[13px] leading-tight text-muted-foreground @2xl:block">
          Breakdowns
        </span>
        <span className="hidden w-[72px] shrink-0 text-center text-[13px] leading-tight text-muted-foreground @2xl:block">
          {stat?.label}
        </span>
        <span className="hidden w-11 shrink-0 @2xl:block" />
      </div>

      <ul className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto [scrollbar-width:none]">
        {teams.map(available => {
          const { team, stats, group, rank } = available;
          const text = describe(available);
          const breakdowns = stats?.brokeDownCount ?? 0;
          const isHot = group === 'main' && isMyTurn;
          return (
            <li key={team} className="flex h-11 shrink-0 items-center gap-0.5 @2xl:gap-1">
              <button
                type="button"
                aria-label={`Team ${team}${group === 'declined' ? ', declined' : ''}`}
                className={cn(
                  'flex h-full min-w-0 flex-1 items-center rounded-lg bg-card pl-1 text-left whitespace-nowrap focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset @2xl:pl-3.5',
                  'not-dark:bg-muted',
                  isHot && 'bg-amber-400 text-zinc-900 not-dark:bg-amber-400',
                  group === 'declined' && 'text-muted-foreground'
                )}
                onClick={() => props.onOpen(team)}
              >
                <span
                  className={cn(
                    'w-3 shrink-0 text-[13px] @2xl:w-5.5',
                    !isHot && 'text-muted-foreground'
                  )}
                >
                  {group === 'need' && rank}
                </span>
                <span className="min-w-0 flex-1 leading-tight">
                  <span
                    className={cn(
                      'block text-[19px] leading-[1.1] font-bold',
                      group === 'declined' && 'line-through'
                    )}
                  >
                    {team}
                  </span>
                  <span
                    className={cn(
                      'block truncate text-[13px] leading-tight tracking-tight @2xl:tracking-normal',
                      group === 'main' && !isHot && 'text-amber-800 dark:text-amber-400',
                      group === 'rest' || group === 'need' ? 'text-muted-foreground' : undefined
                    )}
                  >
                    {typeof text === 'string' ? (
                      text
                    ) : (
                      <>
                        {/* Wide pages have a column for these, so a note fits instead. */}
                        <span className="@2xl:hidden">
                          {need.stat
                            ? statText(stats, need.stat)
                            : breakdowns > 0 && count(breakdowns, 'breakdown')}
                        </span>
                        <span className="hidden @2xl:inline">{notes[team]}</span>
                      </>
                    )}
                  </span>
                </span>
                <span className="hidden w-[72px] shrink-0 text-center tabular-nums @2xl:block">
                  {stats ? breakdowns : '—'}
                </span>
                <span className="hidden w-[72px] shrink-0 text-center tabular-nums @2xl:block">
                  {stat && statText(stats, stat)}
                </span>
              </button>
              {/* Keeps its room when a team can't be added, so the cards stay the same width. */}
              <span className="h-full w-9 shrink-0 @2xl:w-11">
                {props.canAdd(team) && (
                  <button
                    type="button"
                    aria-label={`Add team ${team} ${destination}`}
                    className="grid size-full place-items-center rounded-lg bg-secondary text-secondary-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
                    onClick={event => props.onAdd(team, event)}
                  >
                    <Plus aria-hidden className="size-5" />
                  </button>
                )}
              </span>
            </li>
          );
        })}
        {teams.length === 0 && (
          <li className="p-2 text-sm text-muted-foreground">
            No teams yet. Scout a match or load the event&apos;s schedule, or use Look up.
          </li>
        )}
      </ul>
      <button
        type="button"
        className="h-11 shrink-0 rounded-lg px-2 text-left text-sm text-muted-foreground underline underline-offset-3 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
        onClick={props.onOptions}
      >
        Alliance options
      </button>
    </section>
  );
}
