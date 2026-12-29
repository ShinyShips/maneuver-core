import { AllianceBoard } from '@/core/components/PickListComponents/AllianceBoard';
import { ListBuilder } from '@/core/components/PickListComponents/ListBuilder';
import { Tabs, TabsList, TabsTrigger } from '@/core/components/animate-ui/radix/tabs';
import { useAllTeamStats } from '@/core/hooks/useAllTeamStats';
import { usePickLists } from '@/core/hooks/usePickLists';
import { loadSchedule } from '@/core/lib/matchScheduleStorage';
import { getStoredEventTeams } from '@/core/lib/tba';
import { cn } from '@/core/lib/utils';
import { useMemo, useState } from 'react';

const TABS = { teams: 'Available Teams', alliances: 'Alliances', lists: 'Pick Lists' } as const;
type Tab = keyof typeof TABS;

const normalize = (eventKey: string) => eventKey.trim().toLowerCase();
const currentEvent = () => (localStorage.getItem('eventKey') ?? '').trim();

/** Ranks the teams at an event, and then follows alliance selection. */
const PickListPage = () => {
  const [tab, setTab] = useState<Tab>('teams');
  const [chosenEvent, setChosenEvent] = useState<string | null>(null);
  const { teamStats } = useAllTeamStats();

  const eventKeys = useMemo(
    () =>
      [...new Set(teamStats.map(({ eventKey }) => eventKey).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b)
      ),
    [teamStats]
  );
  const wanted = chosenEvent ?? currentEvent();
  const eventKey =
    eventKeys.find(key => normalize(key) === normalize(wanted)) ?? (wanted || eventKeys[0] || '');
  const pickLists = usePickLists(eventKey);

  const stats = useMemo(
    () => teamStats.filter(team => normalize(team.eventKey) === normalize(eventKey)),
    [teamStats, eventKey]
  );
  /** Teams nobody has scouted can be picked too. */
  const teams = useMemo(() => {
    const byNumber = new Map(stats.map(team => [team.teamNumber, team]));
    const scheduled = loadSchedule(eventKey).flatMap(({ redAlliance, blueAlliance }) =>
      [...redAlliance, ...blueAlliance].map(Number)
    );
    const listed = pickLists.record.lists.flatMap(list => list.teams);
    const everyone = new Set([
      ...byNumber.keys(),
      ...scheduled,
      ...(getStoredEventTeams(eventKey) ?? []),
      ...listed,
    ]);
    return [...everyone]
      .filter(team => team > 0)
      .map(team => ({ team, stats: byNumber.get(team) }));
  }, [stats, eventKey, pickLists.record.lists]);

  const isBoard = tab === 'alliances';
  return (
    <div
      className={cn(
        'flex w-full flex-col gap-3 px-3 pt-2 pb-2.5 md:px-6 cramped:gap-2 cramped:pt-1.5',
        // The alliances fill the screen, and only scroll if it's very short.
        isBoard
          ? 'mb-(--bottom-nav-height) h-[calc(100dvh-var(--header-height)-var(--bottom-nav-height,0px))] min-h-[520px] 2xl:h-[calc(100dvh-var(--header-height)-1rem)]'
          : 'pb-[calc(var(--bottom-nav-height,0px)+1rem)]'
      )}
    >
      <h1 className="sr-only">Pick Lists</h1>
      <Tabs value={tab} onValueChange={value => setTab(value as Tab)} className="shrink-0">
        <TabsList className="grid h-12 w-full grid-cols-3 cramped:h-11">
          {Object.entries(TABS).map(([value, label]) => (
            <TabsTrigger key={value} value={value} className="h-full">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {isBoard ? (
        // The screen starts over for another event.
        <AllianceBoard key={eventKey} eventKey={eventKey} pickLists={pickLists} teams={teams} />
      ) : (
        <div className="mx-auto w-full max-w-4xl">
          <ListBuilder
            pickLists={pickLists}
            view={tab}
            stats={stats}
            eventKey={eventKey}
            eventKeys={eventKeys}
            onEventChange={setChosenEvent}
          />
        </div>
      )}
    </div>
  );
};

export default PickListPage;
