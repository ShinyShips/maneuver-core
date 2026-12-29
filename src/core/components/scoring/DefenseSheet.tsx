import { BottomSheet, BottomSheetContent } from '@/core/components/ui/bottom-sheet';
import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import type { DefensePlay, DefenseResult } from '@/core/lib/defense';
import { isTyping } from '@/core/lib/isTyping';
import { useEffect, useState } from 'react';

const RESULTS: { result: DefenseResult; label: string; meaning: string; hotkey: string }[] = [
  { result: 'very', label: 'Very effective', meaning: 'Stopped most scoring', hotkey: 'a' },
  { result: 'somewhat', label: 'Somewhat effective', meaning: 'Stopped some scoring', hotkey: 's' },
  { result: 'not', label: 'Not effective', meaning: 'Stopped little or none', hotkey: 'd' },
];

interface DefenseSheetProps {
  isOpen: boolean;
  /** A robot that can't drive isn't defending. */
  isDisabled: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** The other alliance. Empty if this match isn't in the schedule. */
  opponents: string[];
  onSave: (play: DefensePlay) => void;
}

/** Asks who the robot defended and how it went. The page owns it, so it works over a field map too. */
export function DefenseSheet(props: DefenseSheetProps) {
  const { isOpen, isDisabled, onOpenChange } = props;

  useEffect(() => {
    if (isOpen || isDisabled) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'q' || event.repeat || isTyping(event.target)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      onOpenChange(true);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isDisabled, onOpenChange]);

  return (
    <BottomSheet open={isOpen} onOpenChange={onOpenChange}>
      <BottomSheetContent title="Who are they defending?">
        <DefenseForm {...props} />
      </BottomSheetContent>
    </BottomSheet>
  );
}

function Hotkey({ children }: { children: string }) {
  return (
    <kbd
      aria-hidden
      className="hidden rounded border px-1.5 text-xs font-normal uppercase opacity-70 pointer-fine:inline"
    >
      {children}
    </kbd>
  );
}

function DefenseForm({ isOpen, opponents, onSave }: DefenseSheetProps) {
  const [team, setTeam] = useState('');
  const number = Number(team);
  const save = (result: DefenseResult) => {
    // The sheet can still be tapped while it slides away.
    if (isOpen && number > 0) onSave({ team: number, result });
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event.target) || ['Escape', 'Tab', 'Enter', ' '].includes(event.key)) return;
      // Otherwise a field map behind the sheet would react to its own keys.
      event.stopImmediatePropagation();
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key.toLowerCase();
      const opponent = opponents[Number(key) - 1];
      const rated = RESULTS.find(({ hotkey }) => hotkey === key);
      if (opponent) setTeam(opponent);
      else if (rated) save(rated.result);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  });

  return (
    <div className="mx-auto grid w-full max-w-xl gap-3">
      {opponents.length > 0 && (
        <div role="group" aria-label="Opponents" className="grid grid-cols-3 gap-2">
          {opponents.map((opponent, index) => (
            <Button
              key={opponent}
              variant={team === opponent ? 'default' : 'outline'}
              aria-pressed={team === opponent}
              aria-keyshortcuts={String(index + 1)}
              className="h-14 text-lg font-bold"
              onClick={() => setTeam(opponent)}
            >
              <Hotkey>{String(index + 1)}</Hotkey>
              {opponent}
            </Button>
          ))}
        </div>
      )}
      <Input
        aria-label="Team number"
        inputMode="numeric"
        autoComplete="off"
        placeholder={opponents.length > 0 ? 'Or type another team' : 'Team number'}
        className="h-11 text-base"
        value={opponents.includes(team) ? '' : team}
        onChange={event => setTeam(event.target.value.replace(/\D/g, '').slice(0, 5))}
      />
      <h3 id="defense-result" className="mt-1 font-semibold">
        How well did it work?
      </h3>
      <div role="group" aria-labelledby="defense-result" className="grid grid-cols-3 gap-2">
        {RESULTS.map(({ result, label, meaning, hotkey }) => (
          <Button
            key={result}
            variant="secondary"
            disabled={number === 0}
            aria-keyshortcuts={hotkey}
            className="h-auto min-h-20 flex-col gap-1 px-1.5 py-2 leading-tight whitespace-normal"
            onClick={() => save(result)}
          >
            <span className="font-bold">
              <Hotkey>{hotkey}</Hotkey> {label}
            </span>
            <span className="text-xs font-normal opacity-80">{meaning}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}
