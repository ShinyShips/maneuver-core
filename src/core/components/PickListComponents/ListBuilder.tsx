import { FooterButton } from '@/core/components/PickListComponents/FooterButton';
import { ListColumn } from '@/core/components/PickListComponents/ListColumn';
import {
  ListOptionsPanel,
  NewListPanel,
  SortPanel,
} from '@/core/components/PickListComponents/ListPanels';
import { ListTabs } from '@/core/components/PickListComponents/ListTabs';
import { PanelFrame } from '@/core/components/PickListComponents/PanelFrame';
import { LOOK_UP } from '@/core/components/PickListComponents/panels';
import { renderTeamPanel } from '@/core/components/PickListComponents/renderTeamPanel';
import type { PanelAction } from '@/core/components/PickListComponents/TeamPanels';
import { TeamsColumn } from '@/core/components/PickListComponents/TeamsColumn';
import { Button } from '@/core/components/ui/button';
import { GenericSelector } from '@/core/components/ui/generic-selector';
import { usePanels } from '@/core/hooks/usePanels';
import type { usePickLists } from '@/core/hooks/usePickLists';
import { useTeamInfo } from '@/core/hooks/useTeamInfo';
import { count, needsFor, ordinal } from '@/core/lib/allianceBoard';
import { findTeam } from '@/core/lib/allianceSelection';
import { loadMyTeam } from '@/core/lib/myTeam';
import {
  addToList,
  createList,
  deleteList,
  isNameTaken,
  moveAbove,
  reorderList,
  swapWithMain,
  takeOffList,
} from '@/core/lib/pickListEdits';
import { pickListStats } from '@/core/lib/pickListStats';
import { isMainList, type PickList, type PickListRecord } from '@/core/lib/pickListStorage';
import { passesFilters } from '@/core/lib/teamFilters';
import { DEFAULT_SORT, isSort, sortTeams, type EventTeam } from '@/core/lib/teamSort';
import { Search } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

const SORT_KEY = 'pickListSort';

interface ListBuilderProps {
  pickLists: ReturnType<typeof usePickLists>;
  view: 'teams' | 'lists';
  onView: (view: 'teams' | 'lists') => void;
  /** Everyone at the event, scouted or not. */
  teams: EventTeam[];
  /** The list to add to and show. The page remembers it while the alliances are open. */
  listId: string;
  onList: (id: string) => void;
  eventKey: string;
  eventKeys: string[];
  onEvent: (eventKey: string) => void;
}

/** Building the lists, usually the night before: choosing teams, and putting them in order. */
export function ListBuilder(props: ListBuilderProps) {
  const { view, onView, teams, onList, eventKey, eventKeys } = props;
  const { record, change, undo, undoLabel, isSaved, setNote } = props.pickLists;
  const { lists, selection, doNotPick } = record;
  const list = lists.find(({ id }) => id === props.listId) ?? lists[0]!;

  const navigate = useNavigate();
  const [myTeam] = useState(() => loadMyTeam() ?? null);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState(() => {
    const saved = localStorage.getItem(SORT_KEY);
    return isSort(saved) ? saved : DEFAULT_SORT;
  });
  const [filters, setFilters] = useState<string[]>([]);
  const [hidesTaken, setHidesTaken] = useState(true);

  const panels = usePanels();
  const { pageRef, isDocked, shown, frame, setPanel, show } = panels;
  const info = useTeamInfo(eventKey, record, teams, myTeam);

  const changeLists = (label: string, update: (lists: PickList[]) => PickListRecord['lists']) =>
    change(label, current => ({ ...current, lists: update(current.lists) }));
  const add = (team: number, id = list.id) =>
    changeLists(`${team} added`, current => addToList(current, id, team));

  const shownTeams = sortTeams(
    teams.filter(
      entry =>
        String(entry.team).includes(search) &&
        passesFilters(entry.stats, filters) &&
        !(hidesTaken && findTeam(selection, entry.team))
    ),
    sortBy,
    doNotPick
  );

  /** Why a team can't or shouldn't be picked. Its places on the lists show elsewhere. */
  const statusOf = (team: number): string | null => {
    const at = findTeam(selection, team);
    if (at) return `Alliance ${at.alliance}`;
    if (selection.declined.includes(team)) return 'Declined';
    if (team === myTeam) return 'Your team';
    return doNotPick.includes(team) ? 'Do not pick' : null;
  };
  const describe = (team: number) => [statusOf(team), info.notes[team]].filter(Boolean).join('. ');
  const describeInList = (team: number) => {
    const breakdowns = info.statsOf(team)?.brokeDownCount ?? 0;
    return [describe(team), breakdowns > 0 && count(breakdowns, 'breakdown')]
      .filter(Boolean)
      .join('. ');
  };

  const actionsFor = (team: number): PanelAction[] => {
    const isAvoided = doNotPick.includes(team);
    const forList = ({ id, name, teams: ranked }: PickList): PanelAction =>
      ranked.includes(team)
        ? {
            label: `Take off ${name} (${ordinal(ranked.indexOf(team) + 1)})`,
            onClick: () => {
              changeLists(`${team} taken off`, current => takeOffList(current, id, team));
              setPanel(null);
            },
          }
        : {
            label: `Add to ${name}`,
            isMain: id === list.id,
            onClick: () => {
              add(team, id);
              setPanel(null);
            },
          };
    return [
      ...(team === myTeam ? [] : [list, ...lists.filter(({ id }) => id !== list.id)].map(forList)),
      {
        label: isAvoided ? 'Can be picked' : 'Do not pick',
        onClick: () => {
          change(`${team} mark`, current => ({
            ...current,
            doNotPick: isAvoided
              ? current.doNotPick.filter(other => other !== team)
              : [...current.doNotPick, team],
          }));
          setPanel(null);
        },
      },
    ];
  };

  const compareFooter = (compared: number[]) => {
    const [a, b] = compared;
    // Only two teams on this list can go above each other.
    if (compared.length !== 2 || !compared.every(team => list.teams.includes(team))) return null;
    const choose = (better: number, other: number) => {
      const next = moveAbove(list.teams, better, other);
      if (next !== list.teams)
        changeLists(`${better} above ${other}`, current => reorderList(current, list.id, next));
      setPanel(null);
    };
    return (
      <div className="grid grid-cols-2 gap-2.5">
        <p className="col-span-2 text-center text-sm text-muted-foreground">
          The better one goes above the other
        </p>
        <Button className="h-12 text-base font-bold" onClick={() => choose(a!, b!)}>
          {a} is better
        </Button>
        <Button className="h-12 text-base font-bold" onClick={() => choose(b!, a!)}>
          {b} is better
        </Button>
      </div>
    );
  };

  const needs = needsFor(lists, pickListStats);
  const need =
    needs.find(({ key }) => key === list.id) ?? needs.find(({ stat }) => stat) ?? needs[0]!;

  const renderPanel = () => {
    switch (shown?.kind) {
      case 'look':
      case 'teams':
      case 'defenders':
        return renderTeamPanel(shown, {
          panels,
          info,
          need,
          adding: {
            addLabel: 'Add',
            canAdd: team => team !== myTeam && !list.teams.includes(team),
            onAdd: (team, event) => {
              if (panels.isDoubleTap(event)) return;
              panels.markTap();
              add(team);
            },
          },
          listed: [...info.everyone].sort((a, b) => a - b),
          actionsFor,
          compareFooter,
          onNote: setNote,
        });
      case 'sort':
        return (
          <PanelFrame {...frame} title="Sort and filter" contentKey="sort">
            <SortPanel
              sortBy={sortBy}
              onSort={key => {
                localStorage.setItem(SORT_KEY, key);
                setSortBy(key);
                setPanel(null);
              }}
              filters={filters}
              onFilters={setFilters}
              hidesTaken={hidesTaken}
              onHidesTaken={setHidesTaken}
            />
          </PanelFrame>
        );
      case 'listOptions':
        return (
          <PanelFrame {...frame} title={list.name} contentKey={`options ${list.id}`}>
            <ListOptionsPanel
              name={list.name}
              role={list.role}
              isMain={isMainList(list)}
              isEmpty={list.teams.length === 0}
              isTaken={name => isNameTaken(lists, name, list.id)}
              onRename={name => {
                changeLists(`renamed ${list.name}`, current =>
                  current.map(other => (other.id === list.id ? { ...other, name } : other))
                );
                setPanel(null);
              }}
              onRole={role =>
                changeLists(`use of ${list.name}`, current =>
                  current.map(other => (other.id === list.id ? { ...other, role } : other))
                )
              }
              onNew={() => show({ kind: 'newList', back: shown })}
              onSwap={() => {
                changeLists(`swapped ${list.name}`, current => swapWithMain(current, list.id));
                setPanel(null);
              }}
              onShare={as => {
                const params = new URLSearchParams({ type: 'pick-lists', event: eventKey });
                navigate(`/${as === 'qr' ? 'qr' : 'json'}-transfer?${params}`);
              }}
              onEmpty={() => {
                changeLists(`emptied ${list.name}`, current => reorderList(current, list.id, []));
                setPanel(null);
              }}
              onDelete={() => {
                changeLists(`deleted ${list.name}`, current => deleteList(current, list.id));
                setPanel(null);
              }}
            />
          </PanelFrame>
        );
      case 'newList': {
        const { back } = shown;
        return (
          <PanelFrame
            {...frame}
            isTall
            title="New list"
            detail="For teams that suit one role, such as defense"
            contentKey="new list"
            onBack={back && (() => show(back))}
          >
            <NewListPanel
              isTaken={name => isNameTaken(lists, name)}
              onCreate={(name, role) => {
                const created = createList(name, role);
                changeLists('new list', current => [...current, created]);
                onList(created.id);
                setPanel(null);
              }}
            />
          </PanelFrame>
        );
      }
      default:
        return null;
    }
  };

  const isFirstUse = lists.every(({ teams: ranked }) => ranked.length === 0);
  const teamsColumn = (
    <div className="flex min-h-0 min-w-0 flex-col gap-3 cramped:gap-2">
      {isFirstUse && (
        <div className="shrink-0 px-1">
          <h2 className="text-lg leading-tight font-bold">Start your {list.name}</h2>
          <p className="text-sm text-muted-foreground">
            Tap Add on the best team, then the next best. You can change the order later.
          </p>
        </div>
      )}
      {!isDocked && lists.length > 1 && (
        <ListTabs lists={lists} selectedId={list.id} onSelect={onList} />
      )}
      <TeamsColumn
        teams={shownTeams}
        total={teams.length}
        search={search}
        onSearch={setSearch}
        sortBy={sortBy}
        filterCount={filters.length}
        onSort={() => show({ kind: 'sort' })}
        list={list}
        myTeam={myTeam}
        describe={describe}
        onOpen={team => show({ kind: 'teams', teams: [team] })}
        onAdd={add}
      />
    </div>
  );
  const listColumn = (
    <div className="flex min-h-0 min-w-0 flex-col gap-3 cramped:gap-2">
      <ListTabs
        lists={lists}
        selectedId={list.id}
        onSelect={onList}
        onNew={() => show({ kind: 'newList' })}
      />
      <ListColumn
        key={list.id}
        list={list}
        statsOf={info.statsOf}
        describe={describeInList}
        isGone={team => !info.isAvailable(team)}
        onOpen={team => show({ kind: 'teams', teams: [team] })}
        onCompare={(team, other) => show({ kind: 'teams', teams: [team, other] })}
        onReorder={(team, next) =>
          changeLists(`${team} moved`, current => reorderList(current, list.id, next))
        }
        onAddTeams={isDocked ? undefined : () => onView('teams')}
      />
    </div>
  );
  const panel = renderPanel();

  return (
    <div ref={pageRef} className="flex min-h-0 flex-1 flex-col gap-3 cramped:gap-2">
      {eventKeys.length > 1 && (
        <div className="flex shrink-0 items-center gap-2 pl-1.5">
          <label htmlFor="pick-list-event" className="text-sm text-muted-foreground">
            Event
          </label>
          <GenericSelector
            id="pick-list-event"
            label="Event"
            className="min-h-11 max-w-60 font-semibold"
            value={eventKey}
            availableOptions={eventKeys}
            onValueChange={props.onEvent}
          />
        </div>
      )}
      {isDocked ? (
        // A panel takes the place of what this tab isn't about.
        <div className="grid min-h-0 flex-1 grid-cols-2 gap-6">
          {view === 'lists' && panel ? panel : teamsColumn}
          {view === 'teams' && panel ? panel : listColumn}
        </div>
      ) : (
        <div className="grid min-h-0 flex-1">
          {view === 'teams' ? teamsColumn : listColumn}
          {panel}
        </div>
      )}
      {!isSaved && (
        <p role="alert" className="shrink-0 text-center text-sm font-bold text-destructive">
          Not saved. This device may be out of space.
        </p>
      )}
      <div className="grid shrink-0 auto-cols-fr grid-flow-col gap-3">
        <FooterButton
          title="Undo"
          detail={undoLabel ?? 'Nothing yet'}
          disabled={undoLabel === null}
          onClick={undo}
        />
        {view === 'teams' && !isDocked ? (
          <FooterButton
            title="See list"
            detail={count(list.teams.length, 'team')}
            onClick={() => onView('lists')}
          />
        ) : (
          <FooterButton title="List options" onClick={() => show({ kind: 'listOptions' })} />
        )}
        <FooterButton
          title="Look up"
          icon={<Search aria-hidden className="size-4" />}
          onClick={() => show(LOOK_UP)}
        />
      </div>
    </div>
  );
}
