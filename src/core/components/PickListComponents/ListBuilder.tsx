import { AvailableTeamsPanel } from '@/core/components/PickListComponents/AvailableTeamsPanel';
import { CreatePickList } from '@/core/components/PickListComponents/CreatePickList';
import { PickListCard } from '@/core/components/PickListComponents/PickListCard';
import type { usePickLists } from '@/core/hooks/usePickLists';
import { findTeam } from '@/core/lib/allianceSelection';
import { MAIN_LIST_ID, type PickList } from '@/core/lib/pickListStorage';
import type { PickList as CardList } from '@/core/types/pickListTypes';
import type { TeamStats } from '@/core/types/team-stats';
import {
  filterOptions,
  getSortValue,
  isAscendingSort,
  type PickListSortOption,
} from '@/game-template/pick-list-config';
import { useState } from 'react';
import { toast } from 'sonner';

interface ListBuilderProps {
  pickLists: ReturnType<typeof usePickLists>;
  view: 'teams' | 'lists';
  stats: TeamStats[];
  eventKey: string;
  eventKeys: string[];
  onEventChange: (eventKey: string) => void;
}

/** Last season's cards for building lists, on top of the new saved lists. Step 6 replaces them. */
export function ListBuilder(props: ListBuilderProps) {
  const { stats, eventKey, eventKeys, onEventChange } = props;
  const { record, change } = props.pickLists;
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<PickListSortOption>('teamNumber');
  const [filters, setFilters] = useState<string[]>([]);
  const [hidesTaken, setHidesTaken] = useState(true);
  const [newName, setNewName] = useState('');
  const [description, setDescription] = useState('');
  /** Teams ticked to show their delete button. */
  const [ticked, setTicked] = useState<string[]>([]);

  const changeList = (label: string, id: string, update: (list: PickList) => PickList) =>
    change(label, current => ({
      ...current,
      lists: current.lists.map(list => (list.id === id ? update(list) : list)),
    }));
  const cards = record.lists.map(
    ({ id, name, teams }, index): CardList => ({
      id: index,
      name,
      description: '',
      teams: teams.map(teamNumber => ({
        id: teamNumber,
        text: `Team ${teamNumber}`,
        teamNumber,
        checked: ticked.includes(`${id} ${teamNumber}`),
      })),
    })
  );

  if (props.view === 'teams') {
    const direction = isAscendingSort(sortBy) ? 1 : -1;
    const shown = stats
      .filter(
        team =>
          String(team.teamNumber).includes(search.trim()) &&
          filters.every(id => filterOptions.find(option => option.id === id)?.predicate(team)) &&
          !(hidesTaken && findTeam(record.selection, team.teamNumber))
      )
      .sort(
        (a, b) =>
          direction * (getSortValue(a, sortBy) - getSortValue(b, sortBy)) ||
          a.teamNumber - b.teamNumber
      );
    return (
      <AvailableTeamsPanel
        teams={shown}
        totalTeams={stats.length}
        pickLists={cards}
        searchFilter={search}
        sortBy={sortBy}
        activeFilterIds={filters}
        hideAllianceAssignedTeams={hidesTaken}
        pickListEvent={eventKey}
        availableEventKeys={eventKeys}
        onSearchChange={setSearch}
        onSortChange={setSortBy}
        onFilterChange={setFilters}
        onToggleHideAllianceAssignedTeams={setHidesTaken}
        onPickListEventChange={onEventChange}
        onAddTeamToList={({ teamNumber }, index) => {
          const { id, name, teams } = record.lists[index]!;
          if (teams.includes(teamNumber)) {
            toast.error(`Team ${teamNumber} is already in ${name}`);
            return;
          }
          changeList(`${teamNumber} added`, id, list => ({
            ...list,
            teams: [...list.teams, teamNumber],
          }));
          toast.success(`Team ${teamNumber} added to ${name}`);
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <CreatePickList
        newListName={newName}
        newListDescription={description}
        onNameChange={setNewName}
        onDescriptionChange={setDescription}
        onCreateList={() => {
          const name = newName.trim();
          if (!name) {
            toast.error('Please enter a list name');
            return;
          }
          const list: PickList = { id: `list-${Date.now()}`, name, role: null, teams: [] };
          change('new list', current => ({ ...current, lists: [...current.lists, list] }));
          setNewName('');
          setDescription('');
        }}
      />
      {cards.map((card, index) => {
        const { id, name } = record.lists[index]!;
        return (
          <PickListCard
            key={id}
            pickList={card}
            teamLookupTeams={stats}
            canDelete={id !== MAIN_LIST_ID}
            onDeleteList={() =>
              change(`deleted ${name}`, current => ({
                ...current,
                lists: current.lists.filter(list => list.id !== id),
              }))
            }
            onUpdateTeams={(_, items) => {
              const teams = items.map(({ teamNumber }) => teamNumber);
              setTicked(current => [
                ...current.filter(entry => !entry.startsWith(`${id} `)),
                ...items.filter(({ checked }) => checked).map(item => `${id} ${item.teamNumber}`),
              ]);
              if (teams.join() !== record.lists[index]!.teams.join())
                changeList(`${name} order`, id, list => ({ ...list, teams }));
            }}
          />
        );
      })}
    </div>
  );
}
