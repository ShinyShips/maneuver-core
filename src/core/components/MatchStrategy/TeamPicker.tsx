import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import { slotName, SLOTS } from '@/core/lib/matchPlan';
import { ChevronRight, Route } from 'lucide-react';
import { useState } from 'react';

interface TeamPickerProps {
  slot: number;
  teams: (number | null)[];
  /** Teams to offer. Any other number can be typed. */
  availableTeams: number[];
  onPick: (team: number | null) => void;
  /** The team's auto, for a slot that has a team. */
  auto?: { name: string | null; onOpen: () => void };
}

/** Puts a team in one slot. Typing part of a number narrows the list. */
export function TeamPicker({ slot, teams, availableTeams, onPick, auto }: TeamPickerProps) {
  const [text, setText] = useState('');
  const typed = Number(text);
  const current = teams[slot];
  const slotOf = (team: number) => SLOTS.find(other => other !== slot && teams[other] === team);

  const matching = availableTeams.filter(team => String(team).includes(text));
  // The number itself, and then the ones that start with it, are the likeliest.
  const rank = (team: number) => (team === typed ? 0 : String(team).startsWith(text) ? 1 : 2);
  const options = [
    ...(typed > 0 && !availableTeams.includes(typed) ? [typed] : []),
    ...(text ? [...matching].sort((a, b) => rank(a) - rank(b)) : matching),
  ];
  // Enter takes the typed number if it's a known team, and otherwise the closest match.
  const closest =
    availableTeams.includes(typed) || !matching.length
      ? typed
      : options.find(team => team !== typed && slotOf(team) === undefined);

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={event => {
        event.preventDefault();
        if (text && closest && slotOf(closest) === undefined) onPick(closest);
      }}
    >
      <div className="flex min-h-9 items-center justify-between gap-2">
        <h2 className="font-semibold">
          {slotName(slot)}
          {current ? ` · ${current}` : ''}
        </h2>
        {current && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onPick(null)}>
            Remove
          </Button>
        )}
      </div>
      {current && auto && (
        <Button
          type="button"
          variant="outline"
          className="h-11 justify-start"
          onClick={auto.onOpen}
        >
          <Route />
          Auto
          <span className="ml-auto truncate font-normal text-muted-foreground">
            {auto.name ?? 'None picked'}
          </span>
          <ChevronRight />
        </Button>
      )}
      <Input
        // A filled slot is usually opened for its auto, so don't bring up the keyboard.
        autoFocus={!current}
        inputMode="numeric"
        autoComplete="off"
        enterKeyHint="done"
        aria-label={`Team for ${slotName(slot)}`}
        placeholder={current ? 'Change team' : 'Type a team number'}
        value={text}
        onChange={event => setText(event.target.value.replace(/\D/g, '').slice(0, 5))}
      />
      <div className="grid max-h-60 grid-cols-3 gap-1 overflow-y-auto">
        {options.map(team => {
          const other = slotOf(team);
          return (
            <Button
              key={team}
              type="button"
              variant={team === current ? 'secondary' : 'outline'}
              className="h-11 flex-col gap-0 px-1"
              disabled={other !== undefined}
              onClick={() => onPick(team)}
            >
              {team}
              {other !== undefined && (
                <span className="text-xs leading-3 font-normal">in {slotName(other)}</span>
              )}
              {other === undefined && !availableTeams.includes(team) && (
                <span className="text-xs leading-3 font-normal">Use this</span>
              )}
            </Button>
          );
        })}
      </div>
      {!options.length && (
        <p className="text-sm text-muted-foreground">
          No teams are loaded for this event yet. Type any team number.
        </p>
      )}
    </form>
  );
}
