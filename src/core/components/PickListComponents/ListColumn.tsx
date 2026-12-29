import { Button } from '@/core/components/ui/button';
import { ordinal } from '@/core/lib/allianceBoard';
import { moveTo, neighborOf } from '@/core/lib/pickListEdits';
import { pickListStats, statText } from '@/core/lib/pickListStats';
import type { PickList } from '@/core/lib/pickListStorage';
import { cn } from '@/core/lib/utils';
import type { TeamStats } from '@/core/types/team-stats';
import { ArrowUpDown, GripVertical } from 'lucide-react';
import { Reorder, useDragControls } from 'motion/react';
import { useRef, useState, type KeyboardEvent } from 'react';

interface ListColumnProps {
  list: PickList;
  statsOf: (team: number) => TeamStats | undefined;
  /** Beside the number, such as "Alliance 3" or a note. */
  describe: (team: number) => string;
  /** Crossed out, because someone picked it or it declined. */
  isGone: (team: number) => boolean;
  onOpen: (team: number) => void;
  onCompare: (team: number, other: number) => void;
  /** The team that moved, and the new order. */
  onReorder: (team: number, teams: number[]) => void;
  /** Goes to the teams that could be added. Leave it out if they're beside the list. */
  onAddTeams?: () => void;
}

/** One list in order. Teams move by dragging, with buttons, or with the arrow keys. */
export function ListColumn(props: ListColumnProps) {
  const { list, onReorder } = props;
  const { teams } = list;
  /** While dragging, so that one drag is one change to undo. */
  const [dragged, setDragged] = useState<number[] | null>(null);
  const [movingTeam, setMovingTeam] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  const order = dragged ?? teams;

  const move = (team: number, place: number, pressed: HTMLElement) => {
    const next = moveTo(teams, team, place);
    if (next.join() === teams.join()) return;
    const row = pressed.closest('li')!;
    const before = row.offsetTop;
    onReorder(team, next);
    setAnnouncement(`${team} is ${ordinal(next.indexOf(team) + 1)} of ${next.length}`);
    requestAnimationFrame(() => {
      // Scrolls along, so that the same button is still under the finger for the next press.
      if (scroller.current) scroller.current.scrollTop += row.offsetTop - before;
      pressed.focus({ preventScroll: true });
    });
  };

  if (teams.length === 0) {
    return (
      <div className="flex-1 space-y-3 p-2">
        <p className="text-muted-foreground">
          No teams on this list yet. {props.onAddTeams ? '' : 'Tap Add beside a team.'}
        </p>
        {props.onAddTeams && (
          <Button className="h-12 text-base font-bold" onClick={props.onAddTeams}>
            Add teams
          </Button>
        )}
      </div>
    );
  }
  return (
    <>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <div
        ref={scroller}
        className="@container relative min-h-0 flex-1 overflow-y-auto [scrollbar-width:none]"
      >
        <Reorder.Group
          as="ol"
          axis="y"
          aria-label={list.name}
          values={order}
          onReorder={setDragged}
          className="flex flex-col gap-2"
        >
          {order.map((team, index) => (
            <ListRow
              key={team}
              {...props}
              team={team}
              index={index}
              isMoving={movingTeam === team}
              onMoving={() => setMovingTeam(movingTeam === team ? null : team)}
              onMove={(place, pressed) => move(team, place, pressed)}
              onDrop={() => {
                if (dragged && dragged.join() !== teams.join()) onReorder(team, dragged);
                setDragged(null);
              }}
            />
          ))}
        </Reorder.Group>
      </div>
    </>
  );
}

interface ListRowProps extends ListColumnProps {
  team: number;
  index: number;
  /** Shows the buttons that move it. */
  isMoving: boolean;
  onMoving: () => void;
  onMove: (place: number, pressed: HTMLElement) => void;
  onDrop: () => void;
}

const TOOL = 'h-11 min-w-0 flex-auto px-2 font-bold';

function ListRow(props: ListRowProps) {
  const { list, team, index, isMoving, onMove } = props;
  const drag = useDragControls();
  const last = list.teams.length - 1;
  const isGone = props.isGone(team);
  const other = neighborOf(list.teams, team);

  const handleKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const place = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: last }[event.key];
    if (place === undefined) return;
    event.preventDefault();
    if (place >= 0) onMove(place, event.currentTarget);
  };

  return (
    <Reorder.Item
      value={team}
      dragListener={false}
      dragControls={drag}
      onDragEnd={props.onDrop}
      className="relative shrink-0 rounded-lg bg-muted dark:bg-card"
      whileDrag={{ zIndex: 10, boxShadow: '0 8px 24px rgb(0 0 0 / 0.4)' }}
      transition={{ duration: 0.15 }}
    >
      <div className="flex h-13 items-center">
        <button
          type="button"
          aria-label={`Move team ${team}, ${ordinal(index + 1)} of ${last + 1}`}
          // Otherwise a finger here would scroll the list.
          className="flex h-full w-18 shrink-0 cursor-grab touch-none items-center gap-2 rounded-lg pl-2.5 text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset active:cursor-grabbing"
          onPointerDown={event => drag.start(event)}
          onKeyDown={handleKey}
        >
          <GripVertical aria-hidden className="size-5" />
          <span className="tabular-nums">{index + 1}</span>
        </button>
        <button
          type="button"
          aria-label={`Team ${team}`}
          className="flex h-full min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
          onClick={() => props.onOpen(team)}
        >
          <span
            className={cn(
              'min-w-14 text-xl font-bold',
              isGone && 'text-muted-foreground line-through'
            )}
          >
            {team}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm">{props.describe(team)}</span>
          <span className="hidden shrink-0 gap-4 text-sm text-muted-foreground @lg:flex">
            {pickListStats.map(stat => (
              <span key={stat.key}>
                {stat.label} {statText(props.statsOf(team), stat)}
              </span>
            ))}
          </span>
        </button>
        <Button
          variant="ghost"
          className="h-full w-12 shrink-0"
          aria-label={`Ways to move team ${team}`}
          aria-expanded={isMoving}
          onClick={props.onMoving}
        >
          <ArrowUpDown aria-hidden className="size-5 text-muted-foreground" />
        </Button>
      </div>
      {isMoving && (
        <div className="flex gap-2 px-2 pb-2">
          <Button
            variant="outline"
            className={TOOL}
            disabled={index === 0}
            onClick={event => onMove(index - 1, event.currentTarget)}
          >
            Up
          </Button>
          <Button
            variant="outline"
            className={TOOL}
            disabled={index === last}
            onClick={event => onMove(index + 1, event.currentTarget)}
          >
            Down
          </Button>
          <Button
            variant="outline"
            className={TOOL}
            disabled={index === 0}
            onClick={event => onMove(0, event.currentTarget)}
          >
            Top
          </Button>
          <Button
            variant="outline"
            className={TOOL}
            disabled={other === undefined}
            onClick={() => other !== undefined && props.onCompare(team, other)}
          >
            Compare
          </Button>
        </div>
      )}
    </Reorder.Item>
  );
}
