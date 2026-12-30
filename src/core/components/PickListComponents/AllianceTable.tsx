import { PICK_NAMES } from '@/core/lib/allianceBoard';
import {
  findTeam,
  nextSpot,
  type AllianceSelection,
  type Spot,
} from '@/core/lib/allianceSelection';
import { cn } from '@/core/lib/utils';
import { Check, TriangleAlert } from 'lucide-react';

interface AllianceTableProps {
  selection: AllianceSelection;
  myTeam: number | null;
  /** The spot being filled or corrected out of turn. */
  filling: Spot | null;
  isSaved: boolean;
  onSpot: (spot: Spot, team: number | null) => void;
}

const isAt = (a: Spot | null, b: Spot) => a?.alliance === b.alliance && a.pick === b.pick;

/** Every alliance at once, without scrolling. Tapping a spot fills, skips to or corrects it. */
export function AllianceTable({ selection, myTeam, filling, isSaved, onSpot }: AllianceTableProps) {
  const { alliances, hasThirdRound, latestPick, turn } = selection;
  const next = nextSpot(selection);
  const target = filling ?? next;
  const mine = myTeam === null ? null : (findTeam(selection, myTeam)?.alliance ?? null);
  const picks = ([0, 1, 2, 3] as const).slice(0, hasThirdRound ? 4 : 3);
  const columns = hasThirdRound
    ? 'grid-cols-[32px_repeat(4,minmax(0,1fr))] @2xl:grid-cols-[72px_repeat(4,minmax(0,1fr))]'
    : 'grid-cols-[36px_repeat(3,minmax(0,1fr))] @2xl:grid-cols-[72px_repeat(3,minmax(0,1fr))]';

  /** What an open spot says. */
  const openText = (spot: Spot) => {
    if (isAt(filling, spot)) return 'Tap';
    const isMine = spot.alliance === mine && spot.pick > 0;
    if (!filling && isAt(next, spot)) {
      if (spot.pick === 0) return 'Who?';
      if (isMine) return hasThirdRound ? 'You' : 'You pick';
      return hasThirdRound ? 'Now' : 'Choosing';
    }
    if (isMine && spot.pick === turn?.round) return hasThirdRound ? 'You' : 'You pick';
    return '–';
  };

  return (
    <section aria-label="Alliances" className="flex min-h-0 min-w-0 flex-col">
      <p
        role="status"
        className={cn(
          'flex h-5 shrink-0 items-center justify-end gap-1 text-sm',
          isSaved ? 'text-muted-foreground' : 'font-bold text-destructive'
        )}
      >
        {isSaved ? (
          <Check aria-hidden className="size-3.5" />
        ) : (
          <TriangleAlert aria-hidden className="size-3.5" />
        )}
        {isSaved ? 'Saved' : 'Not saved'}
      </p>
      <div role="table" aria-label="Alliances" className="flex min-h-0 flex-1 flex-col">
        <div
          role="row"
          className={cn(
            'grid h-8 shrink-0 items-end pb-2 text-center text-[13px] leading-none text-muted-foreground @2xl:text-sm @2xl:leading-none',
            columns
          )}
        >
          <span role="columnheader">
            <span className="sr-only @2xl:not-sr-only">Alliance</span>
          </span>
          {picks.map(pick => (
            <span key={pick} role="columnheader" className="truncate">
              {pick === 0 && hasThirdRound ? (
                <>
                  <span className="@2xl:hidden">Capt.</span>
                  <span className="hidden @2xl:inline">Captain</span>
                </>
              ) : (
                PICK_NAMES[pick]
              )}
            </span>
          ))}
        </div>
        {alliances.map((teams, index) => {
          const alliance = index + 1;
          const isMine = alliance === mine;
          return (
            <div
              key={alliance}
              role="row"
              className={cn(
                'grid max-h-[52px] min-h-8 flex-1 items-stretch rounded-lg @2xl:max-h-15',
                columns,
                isMine && 'bg-amber-400/25 dark:bg-amber-400/13'
              )}
            >
              <span
                role="rowheader"
                className={cn(
                  'flex flex-col justify-center gap-0.5 pl-1 leading-none font-bold @2xl:flex-row @2xl:items-center @2xl:justify-start @2xl:gap-2 @2xl:pl-3',
                  isMine && 'text-amber-800 dark:text-amber-400'
                )}
              >
                <span className="text-lg leading-none @2xl:text-xl @2xl:leading-none">
                  {alliance}
                </span>
                {isMine && <span className="text-xs leading-none @2xl:text-sm">You</span>}
              </span>
              {picks.map(pick => {
                const spot: Spot = { alliance, pick };
                const team = teams[pick];
                const isTarget = isAt(target, spot);
                const isLatest = !filling && isAt(latestPick?.spot ?? null, spot);
                const text = team ?? openText(spot);
                const isWaiting = !isTarget && team === null && text !== '–';
                return (
                  <span key={pick} role="cell" className="px-0.5 py-0.5 @2xl:px-1">
                    <button
                      type="button"
                      aria-label={`Alliance ${alliance}, ${PICK_NAMES[pick]}: ${team ?? 'open'}`}
                      className={cn(
                        'h-full w-full rounded-lg border-2 border-transparent whitespace-nowrap tabular-nums focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                        team === null
                          ? 'text-xs text-muted-foreground @2xl:text-sm'
                          : cn(
                              'font-semibold @2xl:text-[17px]',
                              hasThirdRound
                                ? team > 9999
                                  ? 'text-xs'
                                  : 'text-sm'
                                : team > 9999
                                  ? 'text-sm'
                                  : 'text-[17px]'
                            ),
                        isWaiting &&
                          'border-dashed border-amber-800 font-bold text-amber-800 dark:border-amber-400 dark:text-amber-400',
                        isTarget &&
                          (isMine && !filling && pick > 0
                            ? 'bg-amber-400 font-bold tracking-tight text-zinc-900'
                            : 'bg-primary font-bold tracking-tight text-primary-foreground'),
                        isLatest && 'border-foreground font-bold'
                      )}
                      onClick={() => onSpot(spot, team)}
                    >
                      {text}
                    </button>
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
    </section>
  );
}
