import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import { buildMatchKey, isMatchNumber, matchLabel, type MatchType } from '@/core/lib/matchKeys';
import {
  fillLineup,
  loadScoutedTeams,
  scheduledTeams,
  type ScoutedTeam,
} from '@/core/lib/matchLineup';
import { loadSchedule } from '@/core/lib/matchScheduleStorage';
import { cn } from '@/core/lib/utils';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

interface GameStartSelectTeamProps {
  /** The team number, or an empty string. */
  value: string;
  onChange: (team: string) => void;
  eventKey: string;
  matchType: MatchType;
  matchNumber: string;
  alliance: string;
  scoutName: string;
  /** This device's place on the alliance, from 1 to 3. Zero if it has none. */
  position: number;
  isPractice: boolean;
  onPracticeChange: (isPractice: boolean) => void;
}

/** Offers the teams of this very match. Without a schedule for it, the scout types the team. */
export default function GameStartSelectTeam({
  value,
  onChange,
  eventKey,
  matchType,
  matchNumber,
  alliance,
  scoutName,
  position,
  isPractice,
  onPracticeChange,
}: GameStartSelectTeamProps) {
  const navigate = useNavigate();
  const isReady = isMatchNumber(matchNumber) && (alliance === 'red' || alliance === 'blue');
  const matchKey = isReady ? buildMatchKey(matchType, matchNumber) : '';
  const context = `${eventKey}:${matchKey}:${alliance}:${isPractice}`;

  // What the scout picked counts for that match only. Anything else follows the device's role.
  const [choice, setChoice] = useState(value ? { context, team: value } : null);
  const [scouted, setScouted] = useState<{ context: string; teams: ScoutedTeam[] } | null>(null);

  useEffect(() => {
    if (!isReady || isPractice) return;
    let isCurrent = true;
    const match = { eventKey, matchType, matchNumber, alliance: alliance as 'red' | 'blue' };
    loadScoutedTeams(match, matchKey)
      .then(teams => {
        if (isCurrent) setScouted({ context, teams });
      })
      .catch(error => console.error('Error loading who was scouted:', error));
    return () => {
      isCurrent = false;
    };
  }, [isReady, isPractice, eventKey, matchType, matchNumber, alliance, matchKey, context]);

  const hasSchedule = useMemo(() => loadSchedule(eventKey).length > 0, [eventKey]);
  const slots = useMemo(() => {
    if (!isReady) return [];
    const match = { eventKey, matchType, matchNumber, alliance: alliance as 'red' | 'blue' };
    return fillLineup(
      scheduledTeams(match, isPractice),
      scouted?.context === context && !isPractice ? scouted.teams : [],
      { position, scoutName }
    );
  }, [
    isReady,
    eventKey,
    matchType,
    matchNumber,
    alliance,
    isPractice,
    scouted,
    context,
    position,
    scoutName,
  ]);

  const selected = choice?.context === context ? choice.team : (slots[position - 1]?.team ?? '');
  const isTyped = !!selected && !slots.some(({ team }) => team === selected);
  useEffect(() => {
    if (selected !== value) onChange(selected);
  }, [selected, value, onChange]);

  return (
    <div className="flex w-full flex-col gap-4">
      {!isReady && (
        <p className="text-sm text-muted-foreground">Enter a match number and pick an alliance.</p>
      )}
      {isReady && slots.length === 0 && (
        <div role="status" className="flex flex-col gap-3 rounded-lg border p-3 text-sm">
          <p>
            {matchType !== 'qm'
              ? 'The schedule only has qualification matches. Type the team below.'
              : hasSchedule
                ? `${matchLabel(matchType, matchNumber)} isn't in the schedule. Check the number, or type the team below.`
                : `The schedule${eventKey ? ` for ${eventKey}` : ''} isn't on this device yet. Type the team below, or load the schedule.`}
          </p>
          {!hasSchedule && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-11"
                onClick={() => navigate('/api-data')}
              >
                Load schedule
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="h-11"
                onClick={() => onPracticeChange(true)}
              >
                Practice with made-up teams
              </Button>
            </div>
          )}
        </div>
      )}
      {isPractice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-amber-500 p-3 text-sm"
        >
          Practice with made-up teams. Nothing is saved.
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={() => onPracticeChange(false)}
          >
            Stop
          </Button>
        </div>
      )}

      {slots.map(({ team, insteadOf, isScouted }, index) => {
        const notes = [
          insteadOf && `In for ${insteadOf}`,
          isScouted && 'Scouted',
          index === position - 1 && 'Your position',
        ].filter(Boolean);
        return (
          <Button
            key={team}
            type="button"
            variant="outline"
            aria-pressed={team === selected}
            className={cn(
              'h-12 w-full justify-between text-xl',
              index === position - 1 && 'ring-2 ring-blue-500 ring-offset-2',
              team === selected && 'bg-gray-200 dark:bg-neutral-600'
            )}
            onClick={() => setChoice({ context, team })}
          >
            {team}
            <span className="text-sm font-normal text-muted-foreground">{notes.join(' · ')}</span>
          </Button>
        );
      })}

      {isReady && !isPractice && (
        <div className="flex items-center gap-3">
          <label htmlFor="other-team" className="text-sm font-medium whitespace-nowrap">
            {slots.length ? 'Different team?' : 'Team'}
          </label>
          <Input
            id="other-team"
            inputMode="numeric"
            autoComplete="off"
            placeholder="Team number"
            className="h-12 text-xl"
            value={isTyped ? selected : ''}
            onChange={event => {
              const team = event.target.value.replace(/\D/g, '').slice(0, 5);
              setChoice(team ? { context, team } : null);
            }}
          />
        </div>
      )}
    </div>
  );
}
