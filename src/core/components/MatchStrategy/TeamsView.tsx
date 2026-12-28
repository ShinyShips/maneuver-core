import { Tabs, TabsList, TabsTrigger } from '@/core/components/animate-ui/radix/tabs';
import { Badge } from '@/core/components/ui/badge';
import { addUp, formatPoints, type TeamNumbers } from '@/core/lib/strategyStats';
import { cn } from '@/core/lib/utils';
import type { MatchStrategyConfig, StatPhase } from '@/core/types/match-strategy';
import type { TeamStats } from '@/core/types/team-stats';
import { useState } from 'react';

const ALLIANCES = [
  { name: 'Blue', slots: [3, 4, 5], text: 'text-blue-600 dark:text-blue-400' },
  { name: 'Red', slots: [0, 1, 2], text: 'text-red-600 dark:text-red-400' },
];

interface TeamsViewProps {
  config: MatchStrategyConfig;
  teams: (number | null)[];
  /** By slot, from the chosen source. */
  numbers: (TeamNumbers | null)[];
  /** By slot. Our own scouting, whatever the source. */
  scouted: (TeamStats | null)[];
}

/** All six teams' stats at once, with one set of tabs. */
export function TeamsView({ config, teams, numbers, scouted }: TeamsViewProps) {
  const [tab, setTab] = useState<StatPhase>('overall');
  const columns = config.phases.find(({ id }) => id === tab)?.gridCols ?? 3;

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col gap-2">
      <Tabs value={tab} onValueChange={value => setTab(value as StatPhase)} enableSwipe>
        <TabsList className="grid w-full auto-cols-fr grid-flow-col">
          {config.phases.map(({ id, label }) => (
            <TabsTrigger key={id} value={id}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto md:grid-cols-2">
        {ALLIANCES.map(({ name, slots, text }) => {
          const { points } = addUp(
            slots.map(slot => numbers[slot] ?? null),
            tab
          );
          return (
            <section key={name} aria-label={`${name} alliance`} className="flex flex-col gap-2">
              <h2 className={cn('flex justify-between font-semibold', text)}>
                {name}
                <span className="tabular-nums">{formatPoints(points)}</span>
              </h2>
              {slots.map(slot => (
                <TeamCard
                  key={slot}
                  slot={slot}
                  team={teams[slot] ?? null}
                  numbers={numbers[slot] ?? null}
                  scouted={scouted[slot] ?? null}
                  tab={tab}
                  columns={columns}
                />
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}

interface TeamCardProps {
  slot: number;
  team: number | null;
  numbers: TeamNumbers | null;
  scouted: TeamStats | null;
  tab: StatPhase;
  columns: number;
}

function TeamCard({ slot, team, numbers, scouted, tab, columns }: TeamCardProps) {
  const stats = numbers?.stats[tab] ?? [];
  const matches = scouted?.matchCount ?? 0;
  const brokeDown = scouted?.brokeDownCount ?? 0;
  const noShows = scouted?.noShowCount ?? 0;
  const startPositions = tab === 'auto' ? (scouted?.auto.startPositions ?? []) : [];

  return (
    <article
      aria-label={team ? `Team ${team}` : 'Empty slot'}
      className="flex min-h-28 flex-1 flex-col justify-between gap-2 rounded-lg border bg-card p-3"
    >
      <header className="flex items-baseline gap-2">
        <span
          className={cn(
            'grid size-5 shrink-0 place-items-center self-center rounded text-xs font-bold text-white',
            slot < 3 ? 'bg-red-600' : 'bg-blue-600'
          )}
        >
          {(slot % 3) + 1}
        </span>
        <span className={cn('text-lg leading-6 font-semibold', !team && 'text-muted-foreground')}>
          {team ?? 'No team'}
        </span>
        {team && (
          <span className="ml-auto text-right text-xs text-muted-foreground">
            {matches} {matches === 1 ? 'match' : 'matches'} scouted
            {brokeDown > 0 && <span className="text-foreground"> · Broke down in {brokeDown}</span>}
            {noShows > 0 && (
              <span className="text-foreground">
                {' '}
                · {noShows} no-show{noShows === 1 ? '' : 's'}
              </span>
            )}
          </span>
        )}
      </header>
      {team &&
        (stats.length ? (
          <dl
            className="grid gap-2"
            style={{
              gridTemplateColumns: `repeat(${Math.min(columns, stats.length)}, minmax(0, 1fr))`,
            }}
          >
            {stats.map(({ label, value }) => (
              <div key={label} className="flex flex-col">
                <dt className="truncate text-xs text-muted-foreground" title={label}>
                  {label}
                </dt>
                <dd className="text-lg leading-6 font-bold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">
            {numbers ? 'This source has only a total.' : 'No stats for this team.'}
          </p>
        ))}
      {startPositions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          Starts:
          {startPositions.slice(0, 4).map(({ position, percentage }) => (
            <Badge key={position} variant="secondary">
              {position}: {percentage}%
            </Badge>
          ))}
          {startPositions.length > 4 && (
            <Badge variant="secondary">+{startPositions.length - 4}</Badge>
          )}
        </div>
      )}
    </article>
  );
}
