import { AllianceTable } from '@/core/components/PickListComponents/AllianceTable';
import { AvailableColumn } from '@/core/components/PickListComponents/AvailableColumn';
import {
  BackupsPanel,
  ListsLeft,
  LookUpPanel,
  MyTeamPanel,
  NeedPanel,
  OptionsPanel,
  TeamPanel,
  type PanelAction,
} from '@/core/components/PickListComponents/BoardPanels';
import { PanelFrame } from '@/core/components/PickListComponents/PanelFrame';
import { TurnBar } from '@/core/components/PickListComponents/TurnBar';
import { Button } from '@/core/components/ui/button';
import type { usePickLists } from '@/core/hooks/usePickLists';
import {
  availableTeams,
  describeTurn,
  needsFor,
  ordinal,
  PICK_NAMES,
} from '@/core/lib/allianceBoard';
import {
  canTakeNextSpot,
  chooseSpot,
  createSelection,
  declineTeam,
  findTeam,
  nextSpot,
  placeTeam,
  removeTeam,
  setAllianceCount,
  startThirdRound,
  undoDecline,
  type AllianceSelection,
  type Spot,
} from '@/core/lib/allianceSelection';
import { loadMyTeam, saveMyTeam } from '@/core/lib/myTeam';
import { pickListStats } from '@/core/lib/pickListStats';
import { MAIN_LIST_ID } from '@/core/lib/pickListStorage';
import type { TeamStats } from '@/core/types/team-stats';
import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { toast } from 'sonner';

const NEED_KEY = 'pickListNeed';
/** From here on, panels fit beside the alliances. */
const DOCKED_WIDTH = 1024;
/** Other teams move under the finger after a tap, so a double tap would pick one of those too. */
const DOUBLE_TAP_MS = 350;

type Panel =
  | { kind: 'need' | 'look' | 'options' | 'backups' | 'myTeam' }
  | { kind: 'team'; team: number };

interface AllianceBoardProps {
  pickLists: ReturnType<typeof usePickLists>;
  /** Everyone at the event, scouted or not. */
  teams: { team: number; stats: TeamStats | undefined }[];
}

/** Follows alliance selection: who is left, all the alliances, and whose turn it is. */
export function AllianceBoard({ pickLists, teams }: AllianceBoardProps) {
  const { record, change, undo, undoLabel, isSaved } = pickLists;
  const { selection, lists, doNotPick, notes, backups } = record;

  const [myTeam, setMyTeam] = useState(loadMyTeam);
  const [panel, setPanel] = useState<Panel | null>(() =>
    myTeam === undefined ? { kind: 'myTeam' } : null
  );
  // A sheet that was closed keeps its contents while it slides away.
  const [lastPanel, setLastPanel] = useState(panel);
  if (panel && panel !== lastPanel) setLastPanel(panel);
  const [filling, setFilling] = useState<Spot | null>(null);
  const [needKey, setNeedKey] = useState(() => localStorage.getItem(NEED_KEY));
  const needs = needsFor(lists, pickListStats);
  const need = needs.find(({ key }) => key === needKey) ?? needs[0]!;

  const available = useMemo(
    () => availableTeams(record, teams, need, pickListStats[0]),
    // The need is made again on every render, so compare what it's made of.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [record, teams, need.key]
  );
  const statsOf = (team: number) => teams.find(entry => entry.team === team)?.stats;

  const boardRef = useRef<HTMLDivElement>(null);
  const [isDocked, setIsDocked] = useState(false);
  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const observer = new ResizeObserver(() => setIsDocked(board.clientWidth >= DOCKED_WIDTH));
    observer.observe(board);
    return () => observer.disconnect();
  }, []);

  const update = (label: string, next: AllianceSelection) =>
    change(label, current => ({ ...current, selection: next }));
  const finish = () => {
    setFilling(null);
    setPanel(null);
  };

  const spot = filling ?? nextSpot(selection);
  const mine = myTeam ? (findTeam(selection, myTeam)?.alliance ?? null) : null;
  const turn = describeTurn(selection, myTeam ?? null, filling, available);

  const lastTap = useRef(0);
  // `detail` is 0 for the keyboard, which can't tap twice by accident.
  const isDoubleTap = (event: MouseEvent) =>
    event.detail > 0 && Date.now() - lastTap.current < DOUBLE_TAP_MS;

  const place = (team: number) => {
    if (!spot) return;
    lastTap.current = Date.now();
    const from = findTeam(selection, team);
    const next = placeTeam(selection, team, filling);
    update(`${team} to ${spot.alliance}`, next);
    const below = from && { alliance: from.alliance, pick: 0 as const };
    if (from?.pick === 0 && below && next.alliances[below.alliance - 1]![0] !== null)
      toast.message(`${team} to Alliance ${spot.alliance}. Captains below moved up.`);
    finish();
  };

  const handlePick = (team: number, event: MouseEvent) => {
    if (isDoubleTap(event)) return;
    if (filling || canTakeNextSpot(selection, team)) place(team);
    else setPanel({ kind: 'team', team });
  };

  const handleSpot = (tapped: Spot, team: number | null) => {
    if (spot?.alliance === tapped.alliance && spot.pick === tapped.pick) {
      // It's already waiting for a team, so help find one.
      lastTap.current = Date.now();
      setPanel({ kind: 'look' });
    } else if (team !== null) {
      if (filling) place(team);
      else setPanel({ kind: 'team', team });
    } else {
      const chosen = chooseSpot(selection, tapped);
      if (chosen.selection !== selection) update(`turn to ${tapped.alliance}`, chosen.selection);
      setFilling(chosen.filling);
      setPanel(null);
    }
  };

  const describeTeam = (team: number): string => {
    const at = findTeam(selection, team);
    const declined = selection.declined.includes(team);
    if (at) return `Alliance ${at.alliance}, ${PICK_NAMES[at.pick]}${declined ? '. Declined' : ''}`;
    if (declined) return 'Declined, can’t be picked';
    if (team === myTeam) return 'Your team';
    const on = lists
      .filter(list => list.teams.includes(team))
      .map(
        ({ id, name, teams: ranked }) =>
          `${id === MAIN_LIST_ID ? 'Primary' : name} ${ordinal(ranked.indexOf(team) + 1)}`
      );
    if (doNotPick.includes(team)) on.unshift('Do not pick');
    return on.join(', ') || 'Not on a list';
  };

  const addLabel = !spot
    ? null
    : filling
      ? 'Put here'
      : spot.pick === 0
        ? `Captain of ${spot.alliance}`
        : spot.alliance === mine
          ? 'Pick'
          : `Add to ${spot.alliance}`;

  const teamActions = (team: number): PanelAction[] => {
    const at = findTeam(selection, team);
    const isDeclined = selection.declined.includes(team);
    const isAvoided = doNotPick.includes(team);
    const actions: PanelAction[] = [];
    if (spot && (filling || canTakeNextSpot(selection, team))) {
      const isCaptain = at?.pick === 0;
      actions.push({
        isMain: true,
        label: filling
          ? `Put in Alliance ${filling.alliance}, ${PICK_NAMES[filling.pick]}`
          : isCaptain
            ? `Alliance ${spot.alliance} picks captain ${team}`
            : spot.pick === 0
              ? `Captain of Alliance ${spot.alliance}`
              : `Add to Alliance ${spot.alliance}`,
        explanation: isCaptain && !filling ? 'Captains below move up one alliance.' : undefined,
        onClick: () => place(team),
      });
    }
    if (at) {
      actions.push(
        {
          label: at.pick === 0 ? 'Change captain' : 'Change this pick',
          onClick: () => {
            setFilling(at);
            setPanel(null);
          },
        },
        {
          label: 'Remove',
          onClick: () => {
            update(`${team} removed`, removeTeam(selection, team));
            finish();
          },
        }
      );
    }
    actions.push(
      isDeclined
        ? {
            label: 'Not declined',
            onClick: () => {
              update(`${team} is back`, undoDecline(selection, team));
              finish();
            },
          }
        : {
            label: 'Declined',
            onClick: () => {
              update(`${team} declined`, declineTeam(selection, team));
              finish();
            },
          },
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
      }
    );
    return actions;
  };

  const openTeam = (team: number) => setPanel({ kind: 'team', team });
  const canAdd = (team: number) => filling !== null || canTakeNextSpot(selection, team);
  const renderLookUp = (listed?: number[]) => (
    <LookUpPanel
      listed={listed}
      teams={teams.map(({ team }) => team)}
      describe={describeTeam}
      addLabel={addLabel}
      canAdd={canAdd}
      onAdd={(team, event) => {
        if (!isDoubleTap(event)) place(team);
      }}
      onOpen={openTeam}
    />
  );

  const renderPanel = () => {
    const shown = panel ?? (isDocked ? null : lastPanel);
    const frame = { isDocked, isOpen: panel !== null, onClose: () => setPanel(null) };
    switch (shown?.kind) {
      case 'need':
        return (
          <PanelFrame
            {...frame}
            title="What do you need next?"
            detail="Primary teams still come first"
          >
            <NeedPanel
              needs={needs}
              current={need}
              onChoose={({ key }) => {
                localStorage.setItem(NEED_KEY, key);
                setNeedKey(key);
                setPanel(null);
              }}
            />
          </PanelFrame>
        );
      case 'team':
        return (
          <PanelFrame {...frame} title={`Team ${shown.team}`} detail={describeTeam(shown.team)}>
            <TeamPanel
              team={shown.team}
              stats={statsOf(shown.team)}
              shownStats={pickListStats}
              note={notes[shown.team]}
              actions={teamActions(shown.team)}
            />
          </PanelFrame>
        );
      case 'options':
        return (
          <PanelFrame {...frame} title="Alliance options">
            <OptionsPanel
              allianceCount={selection.alliances.length}
              myTeam={myTeam ?? null}
              backupCount={backups.length}
              onCount={count => {
                update(
                  `${selection.alliances.length} alliances`,
                  setAllianceCount(selection, count)
                );
                setFilling(null);
              }}
              onMyTeam={() => setPanel({ kind: 'myTeam' })}
              onBackups={() => setPanel({ kind: 'backups' })}
              onClear={() => {
                update('the clear', createSelection(selection.alliances.length));
                finish();
              }}
            />
          </PanelFrame>
        );
      case 'backups':
        return (
          <PanelFrame {...frame} isTall title="Backup Teams" detail="In case a robot can’t play">
            <BackupsPanel
              backups={backups}
              describe={describeTeam}
              onChange={(label, next) => change(label, current => ({ ...current, backups: next }))}
            />
          </PanelFrame>
        );
      case 'myTeam': {
        const save = (team: number | null) => {
          saveMyTeam(team);
          setMyTeam(team);
          setPanel(null);
        };
        return (
          <PanelFrame
            {...frame}
            isTall
            // Closing it counts as an answer, so that it only asks once.
            onClose={() => save(myTeam ?? null)}
            title="What’s your team number?"
            detail="It marks your alliance and counts down to your pick"
          >
            <MyTeamPanel myTeam={myTeam ?? null} onSave={save} />
          </PanelFrame>
        );
      }
      case 'look':
        return (
          <PanelFrame {...frame} isTall title="Look up a team">
            {renderLookUp(
              available
                .filter(({ team, group }) => group !== 'declined' || canAdd(team))
                .map(({ team }) => team)
                .sort((a, b) => a - b)
            )}
          </PanelFrame>
        );
      default:
        return isDocked ? (
          <PanelFrame isDocked title="Look up a team">
            {renderLookUp()}
            <ListsLeft lists={lists} available={available} onOpen={openTeam} />
          </PanelFrame>
        ) : null;
    }
  };

  const { latestPick } = selection;
  const twoLines = 'h-12 flex-col gap-0 rounded-lg py-0 leading-tight';
  return (
    <div ref={boardRef} className="@container flex min-h-0 flex-1 flex-col gap-3 cramped:gap-2">
      <TurnBar
        turn={turn}
        onPick={place}
        onCancel={() => setFilling(null)}
        onThirdRound={
          selection.hasThirdRound
            ? undefined
            : () => update('the third round', startThirdRound(selection))
        }
      />
      <div className="grid min-h-0 flex-1 grid-cols-[134fr_207fr] gap-x-2.5 @2xl:grid-cols-2 @2xl:gap-x-6 @5xl:grid-cols-[336fr_392fr_320fr] @5xl:gap-x-8">
        <AvailableColumn
          teams={available}
          need={need}
          mainStat={pickListStats[0]}
          notes={notes}
          myTeam={myTeam ?? null}
          isMyTurn={turn.tone === 'yours'}
          destination={
            spot ? `to Alliance ${spot.alliance}, ${PICK_NAMES[spot.pick]}` : 'to an alliance'
          }
          onPick={handlePick}
          onOpen={openTeam}
          onChooseNeed={() => setPanel({ kind: 'need' })}
          onOptions={() => setPanel({ kind: 'options' })}
        />
        <AllianceTable
          selection={selection}
          myTeam={myTeam ?? null}
          filling={filling}
          isSaved={isSaved}
          onSpot={handleSpot}
        />
        {renderPanel()}
      </div>
      <div className="grid shrink-0 auto-cols-fr grid-flow-col gap-3">
        <Button
          variant="secondary"
          className={twoLines}
          disabled={undoLabel === null}
          onClick={() => {
            undo();
            finish();
          }}
        >
          <span className="text-base leading-tight font-bold">Undo</span>
          <span className="max-w-full truncate text-[13px] leading-tight">
            {undoLabel ?? 'Nothing yet'}
          </span>
        </Button>
        <Button
          variant="secondary"
          className={twoLines}
          disabled={latestPick === null}
          onClick={() => {
            if (!latestPick) return;
            update(`${latestPick.team} declined`, declineTeam(selection, latestPick.team));
            finish();
          }}
        >
          <span className="text-base leading-tight font-bold">Declined</span>
          <span className="text-[13px] leading-tight">{latestPick?.team ?? 'Last pick'}</span>
        </Button>
        {!isDocked && (
          <Button
            variant="secondary"
            className="h-12 rounded-lg text-base font-bold"
            onClick={() => setPanel({ kind: 'look' })}
          >
            <Search aria-hidden />
            Look up
          </Button>
        )}
      </div>
    </div>
  );
}
