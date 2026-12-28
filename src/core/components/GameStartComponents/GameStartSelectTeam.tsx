import { Check } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  ALLIANCE_STYLES,
  ALLIANCES,
} from '@/core/components/GameStartComponents/allianceStyles';
import { SectionHeading } from '@/core/components/GameStartComponents/SectionHeading';
import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import type { GameStartTeam } from '@/core/hooks/useGameStartTeam';
import { isMatchNumber, matchLabel, type MatchType } from '@/core/lib/matchKeys';
import { cn } from '@/core/lib/utils';

interface GameStartSelectTeamProps {
  selection: GameStartTeam;
  eventKey: string;
  matchType: MatchType;
  matchNumber: string;
  isPractice: boolean;
  onPracticeChange: (isPractice: boolean) => void;
  className?: string;
}

/** Both alliances of this very match. Without a schedule for it, the scout types the team. */
export default function GameStartSelectTeam({
  selection,
  eventKey,
  matchType,
  matchNumber,
  isPractice,
  onPracticeChange,
  className,
}: GameStartSelectTeamProps) {
  const navigate = useNavigate();
  const { own, lineup, hasLineup, lastMatch, alliance, team, position, isTyping } = selection;

  const note = () => {
    if (isTyping) return undefined;
    if (isPractice) return 'Made-up teams';
    if (!position) return 'Tap a team';
    if (!own) return undefined;
    return alliance === own.alliance && position === own.position
      ? 'Picked by your role'
      : 'Not your assigned team';
  };

  const whyTyped = () => {
    if (hasLineup) return "For a team that isn't in the line-up.";
    if (!eventKey) return 'Select an event to see the line-up, or type the team.';
    if (!isMatchNumber(matchNumber)) return 'Enter a match number to see the line-up.';
    if (matchType !== 'qm') return "Playoff line-ups aren't in the schedule. Type the team.";
    if (!lastMatch) {
      return `The ${eventKey} schedule isn't on this device yet. Type the team, or load the schedule.`;
    }
    return `${matchLabel(matchType, matchNumber)} isn't in the schedule (1 to ${lastMatch}). Check the number, or type the team.`;
  };

  return (
    <section aria-label="Team to scout" className={cn('flex flex-col gap-1.5', className)}>
      <SectionHeading note={note()}>Team Selection</SectionHeading>

      {isTyping ? (
        <div className="flex flex-col gap-2 rounded-xl border bg-card p-3">
          <p role="status" className="text-sm">
            {whyTyped()}
          </p>
          <div className="flex gap-2">
            <div role="group" aria-label="Alliance" className="grid flex-1 grid-cols-2 gap-1.5">
              {ALLIANCES.map(side => (
                <Button
                  key={side}
                  id={`alliance-${side}`}
                  type="button"
                  variant="outline"
                  aria-pressed={alliance === side}
                  onClick={() => selection.pickAlliance(side)}
                  className={cn(
                    'h-12 border-2 px-1 text-base font-semibold',
                    alliance === side && ALLIANCE_STYLES[side].selected
                  )}
                >
                  {ALLIANCE_STYLES[side].name}
                </Button>
              ))}
            </div>
            <Input
              id="team-number"
              aria-label="Team number"
              inputMode="numeric"
              autoComplete="off"
              placeholder="Team #"
              value={team}
              onChange={event => selection.typeTeam(event.target.value)}
              className="h-12 w-29 text-xl font-bold tabular-nums md:text-xl"
            />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {ALLIANCES.map(side => {
            const style = ALLIANCE_STYLES[side];
            return (
              <div
                key={side}
                role="group"
                aria-label={`${style.name} alliance`}
                className="flex min-w-0 flex-col gap-2 short:gap-1.5"
              >
                <span className={cn('text-sm leading-4 font-bold', style.text)}>{style.name}</span>
                {lineup[side].map(({ team: number, insteadOf, isScouted }, index) => {
                  const isSelected = side === alliance && number === team;
                  const isOwn = side === own?.alliance && index === own.position - 1;
                  const notes = [
                    insteadOf && `In for ${insteadOf}`,
                    isOwn && 'You',
                    isScouted && 'Scouted',
                  ].filter(Boolean);
                  return (
                    <Button
                      key={number}
                      id={`team-${side}-${index + 1}`}
                      type="button"
                      variant="outline"
                      aria-pressed={isSelected}
                      aria-label={[`${style.name} ${index + 1}`, `team ${number}`, ...notes].join(
                        ', '
                      )}
                      onClick={() => selection.pickSlot(side, number)}
                      className={cn(
                        'h-15 justify-start gap-2.5 rounded-xl border-2 px-2.5 sm:h-18 short:h-12',
                        isSelected && style.selected
                      )}
                    >
                      <span
                        className={cn(
                          'grid size-6 shrink-0 place-items-center rounded-md text-sm font-bold',
                          isSelected ? 'bg-white text-black' : style.badge
                        )}
                      >
                        {index + 1}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col text-left leading-tight">
                        <strong className="text-xl leading-6 tabular-nums">{number}</strong>
                        {notes.length > 0 && (
                          <span className="truncate text-xs font-normal">
                            {/* A swap says enough, and there is little room. */}
                            {insteadOf ? notes[0] : notes.join(' · ')}
                          </span>
                        )}
                      </span>
                      {isSelected && <Check aria-hidden className="size-5" strokeWidth={3} />}
                    </Button>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap gap-2 empty:hidden">
        {hasLineup && !isPractice && (
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={isTyping ? selection.backToLineup : selection.startTyping}
          >
            {isTyping ? 'Back to the line-up' : 'Different team?'}
          </Button>
        )}
        {isPractice && (
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={() => onPracticeChange(false)}
          >
            Stop practicing
          </Button>
        )}
        {!isPractice && !lastMatch && eventKey && (
          <div className="grid grid-cols-2 gap-2 max-sm:w-full">
            <Button
              type="button"
              variant="outline"
              className="h-11 px-2 sm:px-4"
              onClick={() => navigate('/api-data')}
            >
              Load schedule
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11 px-2 sm:px-4"
              onClick={() => onPracticeChange(true)}
            >
              Practice match
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
