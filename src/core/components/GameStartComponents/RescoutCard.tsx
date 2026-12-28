import { RefreshCw } from 'lucide-react';
import { ALLIANCE_STYLES } from '@/core/components/GameStartComponents/allianceStyles';
import { matchLabel } from '@/core/lib/matchKeys';
import type { RescoutState } from '@/core/lib/scoutingFlow';
import { cn } from '@/core/lib/utils';

/** Takes the form's place while an old match is scouted again, because nothing is left to choose. */
export function RescoutCard({ rescout }: { rescout: RescoutState }) {
  const { eventKey, matchType, matchNumber, alliance, teams, currentTeamIndex } = rescout;
  const style = ALLIANCE_STYLES[alliance];
  const progress = (index: number) => {
    if (index < currentTeamIndex) return 'Done';
    if (index === currentTeamIndex) return 'Now';
    return index === currentTeamIndex + 1 ? 'Next' : '';
  };

  return (
    <section
      aria-labelledby="rescout-title"
      className="flex flex-col gap-3 rounded-xl border border-amber-600 bg-amber-500/10 p-3.5"
    >
      <h2 id="rescout-title" className="flex items-center gap-2 text-base! font-bold">
        <RefreshCw aria-hidden className="size-4.5 shrink-0" />
        Re-scouting {matchLabel(matchType, matchNumber)}
      </h2>
      <p className="text-sm">
        {eventKey} · {style.name} alliance
        {teams.length > 1 && ` · team ${currentTeamIndex + 1} of ${teams.length}`}. Event, match and
        team are set for you.
      </p>
      <ol className="flex flex-col gap-3 short:sm:flex-row">
        {teams.map((team, index) => (
          <li
            key={team}
            aria-current={index === currentTeamIndex ? 'step' : undefined}
            className={cn(
              'flex min-h-14 flex-1 items-center justify-between gap-3 rounded-xl border-2 px-3',
              index === currentTeamIndex && style.selected
            )}
          >
            <strong className="text-xl tabular-nums">{team}</strong>
            <span className="text-sm">{progress(index)}</span>
          </li>
        ))}
      </ol>
      <p className="text-sm">Submitting replaces the saved entry for that team.</p>
    </section>
  );
}
