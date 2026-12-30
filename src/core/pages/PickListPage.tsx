import { AllianceBoard } from '@/core/components/PickListComponents/AllianceBoard';
import { ChooseEvent } from '@/core/components/PickListComponents/ChooseEvent';
import { OtherEventNotice } from '@/core/components/PickListComponents/OtherEventNotice';
import { ListBuilder } from '@/core/components/PickListComponents/ListBuilder';
import { Tabs, TabsList, TabsTrigger } from '@/core/components/animate-ui/radix/tabs';
import { useAllTeamStats } from '@/core/hooks/useAllTeamStats';
import { useEventSwitch } from '@/core/hooks/useEventSwitch';
import { usePickLists } from '@/core/hooks/usePickLists';
import { adoptEvent, loadSchedule } from '@/core/lib/matchScheduleStorage';
import { getStoredEventTeams } from '@/core/lib/tba';
import { findOtherLists, isStarted, MAIN_LIST_ID } from '@/core/lib/pickListStorage';
import { cn } from '@/core/lib/utils';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

const TABS = { teams: 'Available Teams', alliances: 'Alliances', lists: 'Pick Lists' } as const;
type Tab = keyof typeof TABS;

const normalize = (eventKey: string) => eventKey.trim().toLowerCase();
const currentEvent = () => (localStorage.getItem('eventKey') ?? '').trim();

/** Ranks the teams at an event, and then follows alliance selection. */
const PickListPage = () => {
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>(searchParams.get('tab') === 'lists' ? 'lists' : 'teams');
  const [eventKey, setEventKey] = useState(currentEvent);
  const [listId, setListId] = useState(MAIN_LIST_ID);
  const { confirmEvent, eventSwitchDialog } = useEventSwitch();
  const { teamStats } = useAllTeamStats();

  const pickLists = usePickLists(eventKey);
  const isEmpty = !isStarted(pickLists.record);
  const listEvent = useMemo(() => (isEmpty ? findOtherLists(eventKey) : null), [isEmpty, eventKey]);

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

  const showEvent = async (event: string) => {
    if (!(await confirmEvent(event))) return;
    adoptEvent(event);
    setEventKey(event);
  };

  // Lists are saved by event, so without one they would be out of sight later.
  if (!eventKey) {
    return (
      <>
        {eventSwitchDialog}
        <ChooseEvent
          listEvent={listEvent}
          scoutedEvents={teamStats.map(team => team.eventKey)}
          onShow={showEvent}
          onChoose={setEventKey}
        />
      </>
    );
  }

  return (
    // Every tab fills the screen, and only scrolls if it's very short.
    <div
      className={cn(
        'mb-(--bottom-nav-height) flex h-[calc(100dvh-var(--header-height)-var(--bottom-nav-height,0px))] w-full flex-col gap-3 px-3 pt-2 pb-2.5 md:px-6 2xl:h-[calc(100dvh-var(--header-height)-1rem)] cramped:gap-2 cramped:pt-1.5',
        // The notice needs room of its own.
        listEvent ? 'min-h-[600px]' : 'min-h-[520px]'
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
      {eventSwitchDialog}
      {listEvent && (
        <OtherEventNotice
          listEvent={listEvent}
          selectedEvent={eventKey}
          onShow={() => showEvent(listEvent)}
        />
      )}
      {tab === 'alliances' ? (
        // The screen starts over for another event.
        <AllianceBoard key={eventKey} eventKey={eventKey} pickLists={pickLists} teams={teams} />
      ) : (
        <ListBuilder
          pickLists={pickLists}
          view={tab}
          onView={setTab}
          teams={teams}
          listId={listId}
          onList={setListId}
          eventKey={eventKey}
        />
      )}
    </div>
  );
};

export default PickListPage;
