import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import { cleanSearch, readSearch } from '@/core/lib/teamSearch';
import { cn } from '@/core/lib/utils';
import { useEffect, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react';

interface LookUpPanelProps {
  /** Up to three team numbers with a space between them. */
  text: string;
  onType: (text: string) => void;
  /** Everyone at the event. A typed number searches all of them. */
  teams: number[];
  /** Shown until a number is typed. Leave it out beside other lists. */
  listed?: number[];
  /** Where the list was when a team was opened from it. */
  scrollTop?: number;
  describe: (team: number) => string;
  /** Such as "Add to 2". Null if no spot is waiting for a team. */
  addLabel: string | null;
  canAdd: (team: number) => boolean;
  onAdd: (team: number, event: MouseEvent) => void;
  onOpen: (teams: number[], scrollTop: number) => void;
  /** Above the list, until a number is typed. */
  children?: ReactNode;
}

/** Finds a team by its number, or in a list. With a whole number before it, the two are compared. */
export function LookUpPanel(props: LookUpPanelProps) {
  const { text, teams, listed, scrollTop = 0, describe, addLabel, canAdd } = props;
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { chosen, typed } = readSearch(text);

  const exact = Number(typed);
  const matches = (
    typed
      ? teams.filter(team => String(team).startsWith(typed)).sort((a, b) => a - b)
      : (listed ?? [])
  ).filter(team => !chosen.includes(team));
  // This device may have neither the schedule nor a scouted match for a team. Only offer it when
  // nothing else matches, because the start of a number isn't a team.
  const rows = exact && matches.length === 0 && !chosen.includes(exact) ? [exact] : matches;

  const open = (team: number) => props.onOpen([...chosen, team], list.current?.scrollTop ?? 0);
  const openTyped = () => {
    if (!exact) {
      if (chosen.length > 0) props.onOpen(chosen, 0);
    } else if (rows.includes(exact)) open(exact);
    else if (rows.length === 1) open(rows[0]!);
  };

  const isListed = listed !== undefined;
  useEffect(() => {
    // On a touch screen, the keyboard would cover the list.
    if (isListed && window.matchMedia('(pointer: fine)').matches) input.current?.focus();
  }, [isListed]);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = scrollTop;
  }, [scrollTop]);

  return (
    <>
      <Input
        ref={input}
        aria-label="Team number"
        inputMode="numeric"
        autoComplete="off"
        placeholder="Team number"
        className="h-11 shrink-0 text-lg"
        value={text}
        onChange={event => props.onType(cleanSearch(event.target.value))}
        onKeyDown={event => event.key === 'Enter' && openTyped()}
      />
      <div
        ref={list}
        className={cn('grid content-start gap-3', isListed && 'min-h-0 flex-1 overflow-y-auto')}
      >
        {!text && props.children}
        <ul aria-label={typed ? 'Matching teams' : 'Available teams'} className="grid gap-2">
          {rows.map(team => (
            <li key={team} className="flex items-center gap-3">
              <button
                type="button"
                className="min-h-12 min-w-0 flex-1 rounded-lg text-left leading-tight focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
                onClick={() => open(team)}
              >
                <span className="block text-xl leading-tight font-bold">{team}</span>
                <span className="block text-sm text-muted-foreground">{describe(team)}</span>
              </button>
              {/* While comparing, a tap should only choose who to compare. */}
              {addLabel && chosen.length === 0 && canAdd(team) && (
                <Button
                  variant="secondary"
                  className="h-12 min-w-24 text-base font-bold"
                  onClick={event => props.onAdd(team, event)}
                >
                  {addLabel}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
