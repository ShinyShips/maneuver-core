import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import type { AvailableTeam, Need } from '@/core/lib/allianceBoard';
import { MAX_ALLIANCES } from '@/core/lib/allianceSelection';
import type { PickList } from '@/core/lib/pickListStorage';
import { X } from 'lucide-react';
import { useState, type FormEvent } from 'react';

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

/** The backups so far, in order. It goes above the teams that could be added. */
export function BackupTeams({
  backups,
  describe,
  onOpen,
  onRemove,
}: {
  backups: number[];
  describe: (team: number) => string;
  onOpen: (team: number) => void;
  onRemove: (team: number) => void;
}) {
  if (backups.length === 0) return null;
  return (
    <>
      <ol aria-label="Backup Teams" className="grid gap-2">
        {backups.map((team, index) => (
          <li key={team} className="flex items-center rounded-lg bg-secondary pl-3">
            <span className="w-6 text-sm text-muted-foreground">{index + 1}</span>
            <button
              type="button"
              className="min-h-14 min-w-0 flex-1 rounded-lg text-left leading-tight focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
              onClick={() => onOpen(team)}
            >
              <span className="block text-xl leading-tight font-bold">{team}</span>
              <span className="block text-sm text-muted-foreground">{describe(team)}</span>
            </button>
            <Button
              variant="ghost"
              className="size-12"
              aria-label={`Remove backup team ${team}`}
              onClick={() => onRemove(team)}
            >
              <X />
            </Button>
          </li>
        ))}
      </ol>
      <h3 className="text-sm text-muted-foreground">Available teams</h3>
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
