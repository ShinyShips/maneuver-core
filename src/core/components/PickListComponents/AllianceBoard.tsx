import { AllianceTable } from '@/core/components/PickListComponents/AllianceTable';
import { AvailableColumn } from '@/core/components/PickListComponents/AvailableColumn';
import {
  BackupTeams,
  ListsLeft,
  MyTeamPanel,
  NeedPanel,
  OptionsPanel,
} from '@/core/components/PickListComponents/BoardPanels';
import { LookUpPanel } from '@/core/components/PickListComponents/LookUpPanel';
import { PanelFrame } from '@/core/components/PickListComponents/PanelFrame';
import {
  DefendersPanel,
  TeamActions,
  TeamsPanel,
  type PanelAction,
} from '@/core/components/PickListComponents/TeamPanels';
import { TurnBar } from '@/core/components/PickListComponents/TurnBar';
import { Button } from '@/core/components/ui/button';
import type { usePickLists } from '@/core/hooks/usePickLists';
import { useScoutComments } from '@/core/hooks/useScoutComments';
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
import { defendersOf } from '@/core/lib/defense';
import { loadMyTeam, saveMyTeam } from '@/core/lib/myTeam';
import { pickListStats } from '@/core/lib/pickListStats';
import { MAIN_LIST_ID } from '@/core/lib/pickListStorage';
import { compareTeams } from '@/core/lib/teamComparison';
import { readSearch, searchAfter } from '@/core/lib/teamSearch';
import type { TeamStats } from '@/core/types/team-stats';
import { pickListConfig } from '@/game-template/pick-list-config';
import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { toast } from 'sonner';

const NEED_KEY = 'pickListNeed';
/** From here on, panels fit beside the alliances. */
const DOCKED_WIDTH = 1024;
/** Other teams move under the finger after a tap, so a double tap would pick one of those too. */
const DOUBLE_TAP_MS = 350;

type Panel =
  | { kind: 'need' | 'options' | 'myTeam' }
  | { kind: 'look' | 'backups'; text: string; scrollTop?: number; back?: Panel }
  /** One team, or two or three to compare. */
  | { kind: 'teams'; teams: number[]; back?: Panel }
  | { kind: 'defenders'; target: number; back: Panel };

const LOOK_UP = { kind: 'look', text: '' } as const;

interface AllianceBoardProps {
  eventKey: string;
  pickLists: ReturnType<typeof usePickLists>;
  /** Everyone at the event, scouted or not. */
  teams: { team: number; stats: TeamStats | undefined }[];
}

/** Follows alliance selection: who is left, all the alliances, and whose turn it is. */
export function AllianceBoard({ eventKey, pickLists, teams }: AllianceBoardProps) {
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
  const comments = useScoutComments(eventKey);
  const defense = useMemo(() => {
    const records = teams.flatMap(({ stats }) => stats?.defended ?? []);
    return records.length > 0 ? records : null;
  }, [teams]);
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

  /** Opens a panel with buttons that could be under the finger. */
  const show = (next: Panel) => {
    lastTap.current = Date.now();
    setPanel(next);
  };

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

  const handleSpot = (tapped: Spot, team: number | null) => {
    if (spot?.alliance === tapped.alliance && spot.pick === tapped.pick) {
      // It's already waiting for a team, so help find one.
      show(LOOK_UP);
    } else if (team !== null) {
      if (filling) place(team);
      else show({ kind: 'teams', teams: [team] });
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
    if (!teams.some(entry => entry.team === team)) return 'Not in this event’s data';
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

  const openTeam = (team: number, back?: Panel) => show({ kind: 'teams', teams: [team], back });
  const adding = {
    addLabel,
    canAdd: (team: number) => filling !== null || canTakeNextSpot(selection, team),
    onAdd: (team: number, event: MouseEvent) => {
      if (!isDoubleTap(event)) place(team);
    },
  };
  const everyone = teams.map(({ team }) => team);
  const listed = available
    .filter(({ team, group }) => group !== 'declined' || adding.canAdd(team))
    .map(({ team }) => team)
    .sort((a, b) => a - b);

  const renderPanel = () => {
    const shown = panel ?? (isDocked ? null : lastPanel);
    const frame = { isDocked, isOpen: panel !== null, onClose: () => setPanel(null) };
    switch (shown?.kind) {
      case 'need':
        return (
          <PanelFrame
            {...frame}
            contentKey="need"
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
      case 'teams': {
        const [only, ...others] = shown.teams;
        const { back } = shown;
        const isOne = others.length === 0;
        return (
          <PanelFrame
            {...frame}
            title={isOne ? `Team ${only}` : 'Compare teams'}
            detail={isOne ? describeTeam(only!) : undefined}
            contentKey={shown.teams.join(' ')}
            isTall={back !== undefined}
            onBack={back && (() => show(back))}
            footer={
              isOne && (
                <TeamActions
                  actions={teamActions(only!).map(action => ({
                    ...action,
                    onClick: event => {
                      if (!isDoubleTap(event)) action.onClick(event);
                    },
                  }))}
                />
              )
            }
          >
            <TeamsPanel
              {...adding}
              teams={shown.teams}
              rows={compareTeams(
                shown.teams.map(team => ({
                  team,
                  stats: statsOf(team),
                  note: notes[team],
                  comments: comments.get(team) ?? [],
                })),
                need,
                { stats: pickListStats, roles: pickListConfig.roles, defense }
              )}
              statsOf={statsOf}
              describe={describeTeam}
              onOpen={team => openTeam(team, shown)}
              onCompare={() => show({ kind: 'look', text: searchAfter(shown.teams), back: shown })}
              onDefenders={
                defense ? target => show({ kind: 'defenders', target, back: shown }) : undefined
              }
            />
          </PanelFrame>
        );
      }
      case 'defenders': {
        const { target, back } = shown;
        return (
          <PanelFrame
            {...frame}
            isTall
            title={`Who has defended ${target}?`}
            detail={describeTeam(target)}
            contentKey={`defended ${target}`}
            onBack={() => show(back)}
          >
            <DefendersPanel
              {...adding}
              target={target}
              records={defendersOf(defense ?? [], target)}
              isAvailable={team =>
                findTeam(selection, team) === null && !selection.declined.includes(team)
              }
              statsOf={statsOf}
              notes={notes}
              describe={describeTeam}
              onOpen={team => openTeam(team, shown)}
            />
          </PanelFrame>
        );
      }
      case 'options':
        return (
          <PanelFrame {...frame} contentKey="options" title="Alliance options">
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
              onBackups={() => show({ kind: 'backups', text: '', back: shown })}
              onClear={() => {
                update('the clear', createSelection(selection.alliances.length));
                finish();
              }}
            />
          </PanelFrame>
        );
      case 'backups': {
        const { text, scrollTop, back } = shown;
        const setBackups = (team: number, next: number[]) => {
          lastTap.current = Date.now();
          change(`backup ${team}`, current => ({ ...current, backups: next }));
        };
        return (
          <PanelFrame
            {...frame}
            isTall
            title="Backup Teams"
            detail="In case a robot can’t play"
            contentKey="backups"
            onBack={back && (() => show(back))}
          >
            <LookUpPanel
              text={text}
              onType={typed => setPanel({ kind: 'backups', text: typed, back })}
              teams={everyone}
              listed={available
                .filter(({ team, group }) => group !== 'declined' && !backups.includes(team))
                .map(({ team }) => team)
                .sort((a, b) => a - b)}
              scrollTop={scrollTop}
              describe={team => (backups.includes(team) ? 'Already a backup' : describeTeam(team))}
              addLabel="Add"
              canAdd={team => !backups.includes(team)}
              onAdd={(team, event) => {
                if (isDoubleTap(event)) return;
                setBackups(team, [...backups, team]);
                if (text) setPanel({ kind: 'backups', text: '', back });
              }}
              onOpen={(opened, listTop) =>
                show({
                  kind: 'teams',
                  teams: opened,
                  back: { kind: 'backups', text, scrollTop: listTop, back },
                })
              }
            >
              <BackupTeams
                backups={backups}
                describe={describeTeam}
                onOpen={team => openTeam(team, shown)}
                onRemove={team =>
                  setBackups(
                    team,
                    backups.filter(other => other !== team)
                  )
                }
              />
            </LookUpPanel>
          </PanelFrame>
        );
      }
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
            contentKey="myTeam"
            title="What’s your team number?"
            detail="It marks your alliance and counts down to your pick"
          >
            <MyTeamPanel myTeam={myTeam ?? null} onSave={save} />
          </PanelFrame>
        );
      }
      default: {
        // Beside the alliances, Look up is there whenever nothing else is.
        if (!shown && !isDocked) return null;
        const { text, scrollTop, back } = shown ?? { ...LOOK_UP, scrollTop: 0, back: undefined };
        const { chosen } = readSearch(text);
        return (
          <PanelFrame
            {...frame}
            isTall
            title={chosen.length > 0 ? `Compare with ${chosen.join(' and ')}` : 'Look up a team'}
            contentKey="look"
            onBack={back && (() => show(back))}
            onClose={shown ? frame.onClose : undefined}
          >
            <LookUpPanel
              {...adding}
              text={text}
              onType={typed => setPanel({ kind: 'look', text: typed, back })}
              teams={everyone}
              listed={shown ? listed : undefined}
              scrollTop={scrollTop}
              describe={describeTeam}
              onOpen={(opened, listTop) =>
                show({
                  kind: 'teams',
                  teams: opened,
                  back: { kind: 'look', text, scrollTop: listTop, back },
                })
              }
            />
            {!shown && (
              <ListsLeft lists={lists} available={available} onOpen={team => openTeam(team)} />
            )}
          </PanelFrame>
        );
      }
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
          canAdd={team => spot !== null && adding.canAdd(team)}
          onAdd={adding.onAdd}
          onOpen={team => openTeam(team)}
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
            onClick={() => show(LOOK_UP)}
          >
            <Search aria-hidden />
            Look up
          </Button>
        )}
      </div>
    </div>
  );
}
