import { Button } from '@/core/components/ui/button';
import { Textarea } from '@/core/components/ui/textarea';
import { count } from '@/core/lib/allianceBoard';
import { describeDefense, type DefenseRecord } from '@/core/lib/defense';
import type { ComparisonRow } from '@/core/lib/teamComparison';
import { cn } from '@/core/lib/utils';
import type { TeamStats } from '@/core/types/team-stats';
import { TeamStatsDialog } from '@/game-template/pick-list-config';
import { Fragment, useState, type MouseEvent } from 'react';

const TALL = 'h-12 text-base font-semibold';
/** There can be one for every match, which would push the stats out of reach. */
const SHORTENED: Record<string, { shown: number; more: string }> = {
  comments: { shown: 3, more: 'Show all comments' },
  defense: { shown: 4, more: 'Show all teams' },
};

const COLUMNS = [
  'grid-cols-[104px_minmax(0,1fr)]',
  'grid-cols-[84px_repeat(2,minmax(0,1fr))]',
  // Three leave no room for the labels, so those go above.
  'grid-cols-3',
] as const;

export interface AddProps {
  /** Such as "Add to 2". Null if no spot is waiting for a team. */
  addLabel: string | null;
  canAdd: (team: number) => boolean;
  onAdd: (team: number, event: MouseEvent) => void;
}

interface TeamsPanelProps extends AddProps {
  /** One to three. */
  teams: number[];
  rows: ComparisonRow[];
  /** Of the only team. */
  note: string;
  onNote: (team: number, note: string) => void;
  statsOf: (team: number) => TeamStats | undefined;
  describe: (team: number) => string;
  onOpen: (team: number) => void;
  onCompare: () => void;
  /** Leave this out if nobody recorded any defense. */
  onDefenders?: (team: number) => void;
}

/** Everything known about one team, or two or three side by side. */
export function TeamsPanel(props: TeamsPanelProps) {
  const { teams, rows, addLabel, canAdd } = props;
  const [expanded, setExpanded] = useState<string[]>([]);
  const columns = cn('grid gap-x-2.5', COLUMNS[teams.length - 1]);
  const isWide = teams.length === 3;
  const only = teams.length === 1 ? teams[0]! : null;

  const noteRow = only && (
    <div role="row" className={cn('items-baseline', columns)}>
      <label
        role="rowheader"
        htmlFor="team-note"
        className="text-sm leading-tight text-muted-foreground"
      >
        Your note
      </label>
      <div role="cell">
        <Textarea
          id="team-note"
          rows={1}
          maxLength={200}
          placeholder="Such as “tippy, great driver”"
          className="min-h-11 resize-none py-2 text-base md:text-base"
          value={props.note}
          onChange={event => props.onNote(only, event.target.value)}
        />
      </div>
    </div>
  );

  return (
    <>
      {only && (
        <div className="flex shrink-0 gap-2 *:h-11 *:flex-auto *:px-2 *:text-[15px]">
          <TeamStatsDialog teamNumber={only} teamStats={props.statsOf(only)} variant="outline" />
          <Button variant="outline" onClick={props.onCompare}>
            Compare
          </Button>
          {props.onDefenders && (
            <Button
              variant="outline"
              aria-label={`Who has defended ${only}?`}
              onClick={() => props.onDefenders?.(only)}
            >
              Defenders
            </Button>
          )}
        </div>
      )}
      <div
        role="table"
        aria-label={only ? `Team ${only}` : 'Compare teams'}
        className="grid gap-2.5 bg-inherit"
      >
        {!only && (
          // Reaches over the padding above it, where rows would show while they scroll past.
          <div role="row" className={cn('sticky -top-1 -mt-1 bg-inherit py-1', columns)}>
            {!isWide && <span role="columnheader" />}
            {teams.map(team => (
              <div key={team} role="columnheader" className="flex min-w-0 flex-col gap-1.5">
                <button
                  type="button"
                  className="flex flex-1 flex-col justify-start rounded-lg text-left leading-tight focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                  onClick={() => props.onOpen(team)}
                >
                  <span className="block text-xl leading-tight font-bold">{team}</span>
                  <span className="block text-[13px] leading-tight text-muted-foreground">
                    {props.describe(team)}
                  </span>
                </button>
                {addLabel && canAdd(team) && (
                  <Button
                    variant="secondary"
                    aria-label={`${addLabel}: ${team}`}
                    className="h-11 px-1 text-sm leading-tight font-bold whitespace-normal"
                    onClick={event => props.onAdd(team, event)}
                  >
                    {addLabel}
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
        {rows.map(({ key, label, cells }) => {
          const short = expanded.includes(key) ? undefined : SHORTENED[key];
          const longest = Math.max(...cells.map(({ lines }) => lines.length));
          return (
            <Fragment key={key}>
              <div role="row" className={cn('items-baseline gap-y-0.5', columns)}>
                <span
                  role="rowheader"
                  className={cn(
                    'text-sm leading-tight text-muted-foreground',
                    isWide && 'col-span-3'
                  )}
                >
                  {label}
                </span>
                {cells.map(({ lines, isBest }, index) => (
                  <div
                    key={teams[index]}
                    role="cell"
                    className={cn(
                      'grid min-w-0 gap-1 leading-snug [overflow-wrap:anywhere]',
                      key === 'comments' || key === 'note' || key === 'defense'
                        ? 'text-[15px] leading-snug'
                        : only || isBest
                          ? 'text-base font-semibold'
                          : 'text-base',
                      isBest === false && 'text-muted-foreground'
                    )}
                  >
                    {lines.slice(0, short?.shown).map((line, at) => (
                      <p key={at}>{line}</p>
                    ))}
                  </div>
                ))}
                {short && longest > short.shown && (
                  <Button
                    variant="link"
                    className={cn(
                      'h-11 justify-start px-0 text-foreground underline',
                      isWide ? 'col-span-3' : 'col-span-full col-start-2'
                    )}
                    onClick={() => setExpanded([...expanded, key])}
                  >
                    {short.more}
                  </Button>
                )}
              </div>
              {/* Problems come first, and then what the team itself wrote about them. */}
              {key === 'noShows' && noteRow}
            </Fragment>
          );
        })}
      </div>
      {!only && !isWide && (
        <Button variant="outline" className="h-12 shrink-0 text-base" onClick={props.onCompare}>
          Compare another team
        </Button>
      )}
    </>
  );
}

export interface PanelAction {
  label: string;
  onClick: (event: MouseEvent) => void;
  isMain?: boolean;
  /** Below the button, for what else it does. */
  explanation?: string;
}

/** What can be done with one team. It stays in view below everything known about it. */
export function TeamActions({ actions }: { actions: PanelAction[] }) {
  return (
    <div className="grid gap-2.5">
      {actions
        .filter(({ isMain }) => isMain)
        .map(({ label, explanation, onClick }) => (
          <div key={label} className="grid gap-1">
            <Button className={TALL} onClick={onClick}>
              {label}
            </Button>
            {explanation && (
              <p className="text-center text-sm text-muted-foreground">{explanation}</p>
            )}
          </div>
        ))}
      <div className="grid grid-cols-2 gap-2.5">
        {actions
          .filter(({ isMain }) => !isMain)
          .map(({ label, onClick }) => (
            <Button
              key={label}
              variant="secondary"
              className="h-12 px-2 text-base leading-tight font-semibold whitespace-normal last:odd:col-span-2"
              onClick={onClick}
            >
              {label}
            </Button>
          ))}
      </div>
    </div>
  );
}

interface DefendersPanelProps extends AddProps {
  target: number;
  /** The most effective first. */
  records: DefenseRecord[];
  isAvailable: (team: number) => boolean;
  statsOf: (team: number) => TeamStats | undefined;
  notes: Record<number, string>;
  describe: (team: number) => string;
  onOpen: (team: number) => void;
}

/** Everyone scouts saw defending a team, and how it went. It never says who to defend. */
export function DefendersPanel(props: DefendersPanelProps) {
  const { target, records, isAvailable, addLabel, canAdd } = props;
  const groups = [
    { name: 'Still available', found: records.filter(({ defender }) => isAvailable(defender)) },
    { name: 'Not available', found: records.filter(({ defender }) => !isAvailable(defender)) },
  ].filter(({ found }) => found.length > 0);

  if (groups.length === 0)
    return (
      <p className="text-muted-foreground">Scouts haven’t recorded anyone defending {target}.</p>
    );
  return groups.map(({ name, found }) => (
    <section key={name} aria-label={name} className="grid gap-2">
      <h3 className="text-sm text-muted-foreground">{name}</h3>
      <ul className="grid gap-3">
        {found.map(record => {
          const { defender } = record;
          const breakdowns = props.statsOf(defender)?.brokeDownCount;
          const more = [
            !isAvailable(defender) && props.describe(defender),
            breakdowns !== undefined && count(breakdowns, 'breakdown'),
            props.notes[defender],
          ].filter(Boolean);
          return (
            <li key={defender} className="flex items-center gap-3">
              <button
                type="button"
                className="min-h-12 min-w-0 flex-1 rounded-lg text-left leading-tight focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
                onClick={() => props.onOpen(defender)}
              >
                <span className="block text-xl leading-tight font-bold">{defender}</span>
                <span className="block font-semibold">{describeDefense(record)}</span>
                <span className="block text-sm text-muted-foreground">{more.join('. ')}</span>
              </button>
              {addLabel && isAvailable(defender) && canAdd(defender) && (
                <Button
                  variant="secondary"
                  className="h-12 min-w-24 text-base font-bold"
                  onClick={event => props.onAdd(defender, event)}
                >
                  {addLabel}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  ));
}
