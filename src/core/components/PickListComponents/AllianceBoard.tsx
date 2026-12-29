import { AllianceTable } from '@/core/components/PickListComponents/AllianceTable';
import { AvailableColumn } from '@/core/components/PickListComponents/AvailableColumn';
import {
  BackupTeams,
  ListsLeft,
  MyTeamPanel,
  NeedPanel,
  OptionsPanel,
} from '@/core/components/PickListComponents/BoardPanels';
import { FooterButton } from '@/core/components/PickListComponents/FooterButton';
import { LookUpPanel } from '@/core/components/PickListComponents/LookUpPanel';
import { PanelFrame } from '@/core/components/PickListComponents/PanelFrame';
import { LOOK_UP, type Panel } from '@/core/components/PickListComponents/panels';
import { renderTeamPanel } from '@/core/components/PickListComponents/renderTeamPanel';
import type { PanelAction } from '@/core/components/PickListComponents/TeamPanels';
import { TurnBar } from '@/core/components/PickListComponents/TurnBar';
import { usePanels } from '@/core/hooks/usePanels';
import type { usePickLists } from '@/core/hooks/usePickLists';
import { useTeamInfo } from '@/core/hooks/useTeamInfo';
import { availableTeams, describeTurn, needsFor, PICK_NAMES } from '@/core/lib/allianceBoard';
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
import type { EventTeam } from '@/core/lib/teamSort';
import { loadMyTeam, saveMyTeam } from '@/core/lib/myTeam';
import { pickListStats } from '@/core/lib/pickListStats';
import { Search } from 'lucide-react';
import { useMemo, useState, type MouseEvent } from 'react';
import { toast } from 'sonner';

const NEED_KEY = 'pickListNeed';
interface AllianceBoardProps {
  eventKey: string;
  pickLists: ReturnType<typeof usePickLists>;
  /** Everyone at the event, scouted or not. */
  teams: EventTeam[];
}

/** Follows alliance selection: who is left, all the alliances, and whose turn it is. */
export function AllianceBoard({ eventKey, pickLists, teams }: AllianceBoardProps) {
  const { record, change, undo, undoLabel, isSaved } = pickLists;
  const { selection, lists, doNotPick, backups } = record;

  const [myTeam, setMyTeam] = useState(loadMyTeam);
  const panels = usePanels(() => (myTeam === undefined ? { kind: 'myTeam' } : null));
  const { pageRef, isDocked, shown, frame, setPanel, show, markTap, isDoubleTap } = panels;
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
  const info = useTeamInfo(eventKey, record, teams, myTeam ?? null);

  const update = (label: string, next: AllianceSelection) =>
    change(label, current => ({ ...current, selection: next }));
  const finish = () => {
    setFilling(null);
    setPanel(null);
  };

  const spot = filling ?? nextSpot(selection);
  const mine = myTeam ? (findTeam(selection, myTeam)?.alliance ?? null) : null;
  const turn = describeTurn(selection, myTeam ?? null, filling, available);

  const place = (team: number) => {
    if (!spot) return;
    markTap();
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
  const listed = available
    .filter(({ team, group }) => group !== 'declined' || adding.canAdd(team))
    .map(({ team }) => team)
    .sort((a, b) => a - b);

  const renderPanel = () => {
    if (shown?.kind === 'look' || shown?.kind === 'teams' || shown?.kind === 'defenders') {
      const onNote = pickLists.setNote;
      return renderTeamPanel(shown, {
        panels,
        info,
        need,
        adding,
        listed,
        actionsFor: teamActions,
        onNote,
      });
    }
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
          markTap();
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
              teams={info.everyone}
              listed={available
                .filter(({ team, group }) => group !== 'declined' && !backups.includes(team))
                .map(({ team }) => team)
                .sort((a, b) => a - b)}
              scrollTop={scrollTop}
              describe={team => (backups.includes(team) ? 'Already a backup' : info.describe(team))}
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
                describe={info.describe}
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
      default:
        // Beside the alliances, Look up is there whenever nothing else is.
        return isDocked ? (
          <PanelFrame {...frame} title="Look up a team" contentKey="look" onClose={undefined}>
            <LookUpPanel
              {...adding}
              text=""
              onType={text => setPanel({ kind: 'look', text })}
              teams={info.everyone}
              describe={info.describe}
              onOpen={opened => show({ kind: 'teams', teams: opened })}
            />
            <ListsLeft lists={lists} available={available} onOpen={team => openTeam(team)} />
          </PanelFrame>
        ) : null;
    }
  };

  const { latestPick } = selection;
  return (
    <div ref={pageRef} className="@container flex min-h-0 flex-1 flex-col gap-3 cramped:gap-2">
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
          notes={info.notes}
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
        <FooterButton
          title="Undo"
          detail={undoLabel ?? 'Nothing yet'}
          disabled={undoLabel === null}
          onClick={() => {
            undo();
            finish();
          }}
        />
        <FooterButton
          title="Declined"
          detail={latestPick ? String(latestPick.team) : 'Last pick'}
          disabled={latestPick === null}
          onClick={() => {
            if (!latestPick) return;
            update(`${latestPick.team} declined`, declineTeam(selection, latestPick.team));
            finish();
          }}
        />
        {!isDocked && (
          <FooterButton
            title="Look up"
            icon={<Search aria-hidden className="size-4" />}
            onClick={() => show(LOOK_UP)}
          />
        )}
      </div>
    </div>
  );
}
