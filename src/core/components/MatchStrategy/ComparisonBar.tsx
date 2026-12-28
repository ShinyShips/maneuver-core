import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/core/components/ui/dropdown-menu';
import { Popover, PopoverAnchor, PopoverContent } from '@/core/components/ui/popover';
import type { Alliance } from '@/core/lib/allianceTypes';
import { slotName, type StrategyPhase } from '@/core/lib/matchPlan';
import { addUp, formatPoints, type TeamNumbers } from '@/core/lib/strategyStats';
import { cn } from '@/core/lib/utils';
import type { StatPhase } from '@/core/types/match-strategy';
import { ChevronDown, Route } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { TeamPicker } from './TeamPicker';

/** A team with this many matches scouted has a full bar. */
const FULL_BAR = 8;
/** With fewer matches than this, the averages can still change a lot. */
const FEW_MATCHES = 3;

const TABLE: { phase: StatPhase; label: string; current: StrategyPhase }[] = [
  { phase: 'auto', label: 'Auto', current: 'autonomous' },
  { phase: 'teleop', label: 'Teleop', current: 'teleop' },
  { phase: 'endgame', label: 'Endgame', current: 'endgame' },
];
const SIDES = {
  blue: { name: 'Blue', slots: [3, 4, 5], text: 'text-blue-600 dark:text-blue-400' },
  red: { name: 'Red', slots: [0, 1, 2], text: 'text-red-600 dark:text-red-400' },
};
type Side = keyof typeof SIDES;

interface ComparisonBarProps {
  teams: (number | null)[];
  /** By slot. Null if the source knows nothing about the team. */
  numbers: (TeamNumbers | null)[];
  /** By slot. Leave out when the source isn't our own scouting. */
  matchCounts?: number[];
  phase: StrategyPhase;
  availableTeams: number[];
  alliances: Alliance[];
  /** By slot. The name of its auto, or null. */
  autoNames: (string | null)[];
  /** The field is turned around, so Red is on the left. */
  isRotated: boolean;
  /** Collapsed. The field's player stations still open the list of teams. */
  isHidden?: boolean;
  /** The slot whose team is being chosen. */
  openSlot: number | null;
  onOpenSlotChange: (slot: number | null) => void;
  renderAutos: (slot: number, view: { onBack: () => void; onClose: () => void }) => ReactNode;
  onTeamChange: (slot: number, team: number | null) => void;
  onAllianceChange: (side: Side, alliance: Alliance) => void;
}

/** Both alliances' points, side by side, and the way to change each team. */
export function ComparisonBar({
  teams,
  numbers,
  matchCounts,
  phase,
  availableTeams,
  alliances,
  autoNames,
  isRotated,
  isHidden = false,
  openSlot,
  onOpenSlotChange,
  renderAutos,
  onTeamChange,
  onAllianceChange,
}: ComparisonBarProps) {
  const [isShowingAutos, setIsShowingAutos] = useState(false);
  const setOpenSlot = (slot: number | null) => {
    onOpenSlotChange(slot);
    setIsShowingAutos(false);
  };
  const barRef = useRef<HTMLElement>(null);
  // The list stays open and moves along, so it hangs from whichever slot is being filled.
  const lastSlot = useRef(0);
  if (openSlot !== null) lastSlot.current = openSlot;
  /** In the bar, or at the end of the field without it. */
  const slotButton = () =>
    document.querySelector<HTMLElement>(`[data-team-slot="${lastSlot.current}"]`);
  const anchor = useRef({
    getBoundingClientRect: () => slotButton()?.getBoundingClientRect() ?? new DOMRect(),
  });
  // Autos open over the other alliance's half, so that they don't cover the paths to compare.
  const isOwnHalfLeft = lastSlot.current >= 3 !== isRotated;
  const autosAnchor = useRef({ getBoundingClientRect: () => new DOMRect() });
  autosAnchor.current.getBoundingClientRect = () => {
    const area = barRef.current ?? document.querySelector('[data-testid=strategy-field]');
    const { left, right, top, bottom } = area?.getBoundingClientRect() ?? new DOMRect();
    return new DOMRect(isOwnHalfLeft ? right : left, isHidden ? top : bottom, 0, 0);
  };
  // Beside the field, a list can use the full height of the screen.
  const side = !isHidden ? 'bottom' : isOwnHalfLeft !== isShowingAutos ? 'right' : 'left';

  const pick = (slot: number, team: number | null) => {
    onTeamChange(slot, team);
    // The rest of this alliance comes first, and then the other one.
    const order = [...Array(5).keys()].map(step => (slot + 1 + step) % 6);
    const next = team === null ? undefined : order.find(other => teams[other] === null);
    setOpenSlot(next ?? null);
  };

  const pointsOf = (side: Side, statPhase: StatPhase) =>
    addUp(
      SIDES[side].slots.map(slot => numbers[slot] ?? null),
      statPhase
    );

  const current = TABLE.find(row => row.current === phase)!;
  const total = (side: Side) => {
    const { name, slots, text } = SIDES[side];
    const { points, count } = pointsOf(side, 'overall');
    const label = <span className={cn('text-sm font-semibold', text)}>{name}</span>;
    return (
      <div
        className={cn(
          'flex w-20 shrink-0 xl:w-24 flex-col justify-center',
          side === 'red' && 'lg:order-last lg:items-end short:sm:order-last short:sm:items-end'
        )}
      >
        {alliances.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`Choose an alliance for ${name}`}
              className="flex min-h-7 items-center gap-1 rounded hover:underline"
            >
              {label}
              <ChevronDown className={cn('size-4', text)} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align={side === 'red' ? 'end' : 'start'}>
              {alliances.map(alliance => (
                <DropdownMenuItem
                  key={alliance.id}
                  className="min-h-11"
                  onClick={() => onAllianceChange(side, alliance)}
                >
                  Alliance {alliance.allianceNumber}
                  <span className="text-muted-foreground">
                    {[alliance.captain, alliance.pick1, alliance.pick2].filter(Boolean).join(', ')}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          label
        )}
        <span data-testid={`${side}-total`} className="text-2xl leading-7 font-bold tabular-nums">
          {formatPoints(points)}
        </span>
        {/* Phones have no room for the table of phases. */}
        <span className="hidden text-xs text-muted-foreground max-sm:block short:block">
          {current.label} {formatPoints(pointsOf(side, current.phase).points)}
        </span>
        <span className="text-xs text-muted-foreground max-sm:hidden short:hidden">
          {count < slots.length && slots.some(slot => teams[slot])
            ? `${count} of ${slots.length} teams`
            : 'Total points'}
        </span>
      </div>
    );
  };

  const teamButton = (slot: number) => {
    const team = teams[slot] ?? null;
    const matches = matchCounts?.[slot] ?? 0;
    const points = numbers[slot]?.totals.overall;
    return (
      <button
        key={slot}
        type="button"
        data-team-slot={slot}
        aria-haspopup="dialog"
        aria-expanded={openSlot === slot}
        aria-label={
          team
            ? `${slotName(slot)}, team ${team}, ${points === undefined ? 'no stats' : `${formatPoints(points)} points`}`
            : `Pick ${slotName(slot)}`
        }
        onClick={() => setOpenSlot(openSlot === slot ? null : slot)}
        className="relative flex h-14 min-w-0 flex-1 flex-col justify-center rounded-lg border bg-background px-1.5 pb-1 sm:px-2 short:h-12 short:pb-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-expanded:ring-2 aria-expanded:ring-foreground"
      >
        <span className="flex min-w-0 items-center gap-1 text-sm sm:gap-1.5 sm:text-base short:text-sm">
          <span
            className={cn(
              'grid size-5 shrink-0 place-items-center rounded text-xs font-bold text-white',
              slot < 3 ? 'bg-red-600' : 'bg-blue-600',
              // On the smallest screens the whole team number matters more.
              team && 'max-[340px]:hidden short:max-[800px]:hidden'
            )}
          >
            {(slot % 3) + 1}
          </span>
          <span className={cn('truncate', !team && 'text-muted-foreground')}>{team ?? 'Pick'}</span>
        </span>
        {team && (
          <span className="text-sm leading-4 font-semibold tabular-nums">
            {points === undefined ? (
              <span className="font-normal whitespace-nowrap text-muted-foreground">No stats</span>
            ) : (
              formatPoints(points)
            )}
          </span>
        )}
        {autoNames[slot] && (
          <Route aria-label="Auto picked" className="absolute right-1.5 bottom-3 size-4" />
        )}
        {team && matchCounts && (
          <span
            title={`${matches} ${matches === 1 ? 'match' : 'matches'} scouted`}
            className="absolute inset-x-2 bottom-1 h-1 overflow-hidden rounded-full bg-muted"
          >
            <span
              className="block h-full"
              style={{
                width: `${Math.min(1, matches / FULL_BAR) * 100}%`,
                background:
                  matches < FEW_MATCHES
                    ? 'repeating-linear-gradient(90deg, #f59e0b 0 6px, transparent 6px 9px)'
                    : 'var(--muted-foreground)',
              }}
            />
          </span>
        )}
      </button>
    );
  };

  const alliance = (side: Side) => (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {total(side)}
      <div className="flex min-w-0 flex-1 gap-1 sm:gap-2">{SIDES[side].slots.map(teamButton)}</div>
    </div>
  );

  return (
    <>
      {!isHidden && (
        <section
          ref={barRef}
          aria-label="Alliance comparison"
          className="flex shrink-0 flex-col gap-2 rounded-xl border bg-card p-2 lg:flex-row lg:items-center short:p-1.5 short:sm:flex-row short:sm:items-center xl:gap-4 xl:px-4"
        >
          {alliance('blue')}
          <div className="flex shrink-0 justify-center max-sm:hidden short:hidden">
            <table className="text-sm leading-5 tabular-nums">
              <tbody>
                {TABLE.map(({ phase: statPhase, label, current }) => {
                  const blue = pointsOf('blue', statPhase).points;
                  const red = pointsOf('red', statPhase).points;
                  return (
                    <tr key={statPhase}>
                      <td
                        className={cn(
                          'min-w-12 pr-2 text-right',
                          SIDES.blue.text,
                          (blue ?? 0) > (red ?? 0) && 'font-bold'
                        )}
                      >
                        {formatPoints(blue)}
                      </td>
                      <th
                        scope="row"
                        className={cn(
                          'rounded px-3 font-normal text-muted-foreground',
                          current === phase && 'bg-muted text-foreground'
                        )}
                      >
                        {label}
                      </th>
                      <td
                        className={cn(
                          'min-w-12 pl-2',
                          SIDES.red.text,
                          (red ?? 0) > (blue ?? 0) && 'font-bold'
                        )}
                      >
                        {formatPoints(red)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {alliance('red')}
        </section>
      )}

      <Popover
        open={openSlot !== null}
        onOpenChange={isOpen => {
          if (!isOpen) setOpenSlot(null);
        }}
      >
        <PopoverAnchor virtualRef={isShowingAutos ? autosAnchor : anchor} />
        <PopoverContent
          aria-label="Choose a team"
          side={side}
          collisionPadding={8}
          className="flex max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-1rem)] flex-col p-3"
          onInteractOutside={event => {
            // The buttons open, move and close the list themselves.
            if ((event.target as Element).closest('[data-team-slot]')) event.preventDefault();
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            slotButton()?.focus();
          }}
        >
          {openSlot !== null &&
            isShowingAutos &&
            renderAutos(openSlot, {
              onBack: () => setIsShowingAutos(false),
              onClose: () => setOpenSlot(null),
            })}
          {openSlot !== null && !isShowingAutos && (
            <TeamPicker
              auto={{ name: autoNames[openSlot] ?? null, onOpen: () => setIsShowingAutos(true) }}
              key={openSlot}
              slot={openSlot}
              teams={teams}
              availableTeams={availableTeams}
              onPick={team => pick(openSlot, team)}
            />
          )}
        </PopoverContent>
      </Popover>
    </>
  );
}
