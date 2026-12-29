import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import type { AvailableTeam, Need } from '@/core/lib/allianceBoard';
import { MAX_ALLIANCES } from '@/core/lib/allianceSelection';
import { statText, type PickListStat } from '@/core/lib/pickListStats';
import type { PickList } from '@/core/lib/pickListStorage';
import { cn } from '@/core/lib/utils';
import type { TeamStats } from '@/core/types/team-stats';
import { TeamStatsDialog } from '@/game-template/pick-list-config';
import { X } from 'lucide-react';
import { useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';

const TALL = 'h-12 text-base font-semibold';

const toTeam = (text: string) => text.replace(/\D/g, '').slice(0, 5);

export function NeedPanel({
  needs,
  current,
  onChoose,
}: {
  needs: Need[];
  current: Need;
  onChoose: (need: Need) => void;
}) {
  return (
    <div role="group" aria-label="What do you need next?" className="grid gap-2.5">
      {needs.map(need => (
        <Button
          key={need.key}
          variant={need.key === current.key ? 'default' : 'secondary'}
          aria-pressed={need.key === current.key}
          className={`${TALL} justify-start whitespace-normal`}
          onClick={() => onChoose(need)}
        >
          {need.label}
        </Button>
      ))}
    </div>
  );
}

export interface PanelAction {
  label: string;
  onClick: () => void;
  isMain?: boolean;
  /** Below the button, for what else it does. */
  explanation?: string;
}

export function TeamPanel({
  team,
  stats,
  shownStats,
  note,
  actions,
}: {
  team: number;
  stats: TeamStats | undefined;
  shownStats: PickListStat[];
  note: string | undefined;
  actions: PanelAction[];
}) {
  const rows: [string, ReactNode][] = [
    ...shownStats.map((stat): [string, ReactNode] => [stat.label, statText(stats, stat)]),
    ['Breakdowns', stats ? (stats.brokeDownCount ?? 0) : '—'],
    ['No-shows', stats ? (stats.noShowCount ?? 0) : '—'],
    ['Matches scouted', stats?.matchCount ?? 0],
    ...(note ? [['Note', note] as [string, ReactNode]] : []),
  ];
  const [main, others] = [actions.filter(a => a.isMain), actions.filter(a => !a.isMain)];
  return (
    <>
      <dl className="grid grid-cols-[104px_1fr] items-baseline gap-x-2 gap-y-2">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-sm leading-tight text-muted-foreground">{label}</dt>
            <dd className="text-base font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <TeamStatsDialog
        teamNumber={team}
        teamStats={stats}
        variant="outline"
        className="h-12 text-base"
      />
      {main.map(({ label, explanation, onClick }) => (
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
        {others.map(({ label, onClick }) => (
          <Button key={label} variant="secondary" className={TALL} onClick={onClick}>
            {label}
          </Button>
        ))}
      </div>
    </>
  );
}

export function LookUpPanel({
  teams,
  listed,
  describe,
  addLabel,
  canAdd,
  onAdd,
  onOpen,
}: {
  /** Everyone at the event. A typed number searches all of them. */
  teams: number[];
  /** Shown until a number is typed. Leave it out beside other lists. */
  listed?: number[];
  describe: (team: number) => string;
  /** Such as "Add to 2". Null if no spot is waiting for a team. */
  addLabel: string | null;
  canAdd: (team: number) => boolean;
  onAdd: (team: number, event: MouseEvent) => void;
  onOpen: (team: number) => void;
}) {
  const [typed, setTyped] = useState('');
  const exact = Number(typed);
  const matches = typed
    ? teams.filter(team => String(team).startsWith(typed)).sort((a, b) => a - b)
    : (listed ?? []);
  // This device may have neither the schedule nor a scouted match for a team. Only offer it when
  // nothing else matches, because the start of a number isn't a team.
  const rows = exact && matches.length === 0 ? [exact] : matches;
  return (
    <>
      <Input
        aria-label="Team number"
        inputMode="numeric"
        autoComplete="off"
        placeholder="Team number"
        className="h-11 shrink-0 text-lg"
        // On a touch screen, the keyboard would cover the list.
        autoFocus={listed && window.matchMedia('(pointer: fine)').matches}
        value={typed}
        onChange={event => setTyped(toTeam(event.target.value))}
        onKeyDown={event => {
          if (event.key !== 'Enter' || !exact) return;
          onOpen(exact);
        }}
      />
      <ul
        aria-label={typed ? 'Matching teams' : 'Available teams'}
        className={cn('grid content-start gap-2', listed && 'min-h-0 flex-1 overflow-y-auto')}
      >
        {rows.map(team => (
          <li key={team} className="flex items-center gap-3">
            <button
              type="button"
              className="min-h-12 min-w-0 flex-1 rounded-lg text-left leading-tight focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
              onClick={() => onOpen(team)}
            >
              <span className="block text-xl leading-tight font-bold">{team}</span>
              <span className="block text-sm text-muted-foreground">
                {teams.includes(team) ? describe(team) : 'Not in this event’s data'}
              </span>
            </button>
            {addLabel && canAdd(team) && (
              <Button
                variant="secondary"
                className="h-12 min-w-24 text-base font-bold"
                onClick={event => {
                  setTyped('');
                  onAdd(team, event);
                }}
              >
                {addLabel}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Who is left on each list, best first. */
export function ListsLeft({
  lists,
  available,
  onOpen,
}: {
  lists: PickList[];
  available: AvailableTeam[];
  onOpen: (team: number) => void;
}) {
  const canPick = new Set(
    available
      .filter(({ group }) => group !== 'declined' && group !== 'doNotPick')
      .map(({ team }) => team)
  );
  return (
    <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-4">
      {lists
        .filter(list => list.teams.length > 0)
        .map(({ id, name, teams }) => {
          const left = teams.filter(team => canPick.has(team));
          return (
            <section key={id} aria-label={name} className="min-w-0">
              <h3 className="truncate font-semibold">{name}</h3>
              <p className="text-sm text-muted-foreground">
                {left.length} of {teams.length} left
              </p>
              <ol>
                {left.map(team => (
                  <li key={team}>
                    <button
                      type="button"
                      aria-label={`Team ${team}, number ${teams.indexOf(team) + 1}`}
                      className="flex h-9 w-full items-center gap-2 rounded text-left text-[17px] font-semibold focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                      onClick={() => onOpen(team)}
                    >
                      <span className="w-5 text-sm font-normal text-muted-foreground">
                        {teams.indexOf(team) + 1}
                      </span>
                      {team}
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          );
        })}
    </div>
  );
}

function NumberForm({
  label,
  button,
  initial = '',
  onSubmit,
}: {
  label: string;
  button: string;
  initial?: string;
  onSubmit: (team: number) => void;
}) {
  const [typed, setTyped] = useState(initial);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!Number(typed)) return;
    onSubmit(Number(typed));
    setTyped('');
  };
  return (
    <form className="flex gap-2.5" onSubmit={submit}>
      <Input
        aria-label={label}
        inputMode="numeric"
        autoComplete="off"
        placeholder={label}
        className="h-12 text-lg"
        value={typed}
        onChange={event => setTyped(toTeam(event.target.value))}
      />
      <Button type="submit" className={`${TALL} px-6`} disabled={!Number(typed)}>
        {button}
      </Button>
    </form>
  );
}

export function MyTeamPanel({
  myTeam,
  onSave,
}: {
  myTeam: number | null;
  onSave: (team: number | null) => void;
}) {
  return (
    <>
      <NumberForm
        label="Your team number"
        button="Save"
        initial={String(myTeam ?? '')}
        onSubmit={onSave}
      />
      <Button variant="secondary" className={TALL} onClick={() => onSave(null)}>
        {myTeam ? 'Remove it' : 'Not now'}
      </Button>
    </>
  );
}

export function BackupsPanel({
  backups,
  describe,
  onChange,
}: {
  backups: number[];
  describe: (team: number) => string;
  onChange: (label: string, backups: number[]) => void;
}) {
  return (
    <>
      <NumberForm
        label="Team number"
        button="Add"
        onSubmit={team => backups.includes(team) || onChange(`backup ${team}`, [...backups, team])}
      />
      <ol className="grid gap-2">
        {backups.map((team, index) => (
          <li key={team} className="flex items-center gap-3 rounded-lg bg-secondary pl-3">
            <span className="text-sm text-muted-foreground">{index + 1}</span>
            <span className="text-lg font-bold">{team}</span>
            <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
              {describe(team)}
            </span>
            <Button
              variant="ghost"
              className="size-11"
              aria-label={`Remove backup team ${team}`}
              onClick={() =>
                onChange(
                  `backup ${team}`,
                  backups.filter(other => other !== team)
                )
              }
            >
              <X />
            </Button>
          </li>
        ))}
      </ol>
    </>
  );
}

export function OptionsPanel({
  allianceCount,
  myTeam,
  backupCount,
  onCount,
  onMyTeam,
  onBackups,
  onClear,
}: {
  allianceCount: number;
  myTeam: number | null;
  backupCount: number;
  onCount: (count: number) => void;
  onMyTeam: () => void;
  onBackups: () => void;
  onClear: () => void;
}) {
  return (
    <>
      <div className="flex items-center gap-2.5">
        <span className="flex-1 leading-tight">
          Number of alliances
          <span className="block text-sm text-muted-foreground">
            Events with 24 teams or fewer have fewer than 8
          </span>
        </span>
        <Button
          variant="secondary"
          className="size-12 text-xl"
          aria-label="Fewer alliances"
          disabled={allianceCount <= 2}
          onClick={() => onCount(allianceCount - 1)}
        >
          −
        </Button>
        <output className="w-6 text-center text-xl font-bold">{allianceCount}</output>
        <Button
          variant="secondary"
          className="size-12 text-xl"
          aria-label="More alliances"
          disabled={allianceCount >= MAX_ALLIANCES}
          onClick={() => onCount(allianceCount + 1)}
        >
          +
        </Button>
      </div>
      <Button variant="secondary" className={TALL} onClick={onBackups}>
        Backup Teams{backupCount > 0 && ` (${backupCount})`}
      </Button>
      <Button variant="secondary" className={TALL} onClick={onMyTeam}>
        Your team{myTeam ? `: ${myTeam}` : ' number'}
      </Button>
      <Button variant="ghost" className={`${TALL} mt-2 text-destructive`} onClick={onClear}>
        Clear Alliances
      </Button>
    </>
  );
}
