import { LookUpPanel } from '@/core/components/PickListComponents/LookUpPanel';
import { PanelFrame } from '@/core/components/PickListComponents/PanelFrame';
import type { TeamPanelState } from '@/core/components/PickListComponents/panels';
import {
  DefendersPanel,
  TeamActions,
  TeamsPanel,
  type AddProps,
  type PanelAction,
} from '@/core/components/PickListComponents/TeamPanels';
import type { Panels } from '@/core/hooks/usePanels';
import type { TeamInfo } from '@/core/hooks/useTeamInfo';
import type { Need } from '@/core/lib/allianceBoard';
import { defendersOf } from '@/core/lib/defense';
import { pickListStats } from '@/core/lib/pickListStats';
import { compareTeams } from '@/core/lib/teamComparison';
import { readSearch, searchAfter } from '@/core/lib/teamSearch';
import { pickListConfig } from '@/game-template/pick-list-config';
import type { ReactNode } from 'react';

interface TeamPanelOptions {
  panels: Panels;
  info: TeamInfo;
  /** What to show first about a team. */
  need: Need;
  adding: AddProps;
  /** The teams in Look up, until a number is typed. */
  listed: number[];
  /** What can be done with one team. */
  actionsFor: (team: number) => PanelAction[];
  /** Below two or three teams that are compared. */
  compareFooter?: (teams: number[]) => ReactNode;
  onNote: (team: number, note: string) => void;
}

/**
 * Look up, one team, comparing, and who has defended a team. It's a function and not a component, so
 * that a sheet stays open while it goes from one panel to another.
 */
export function renderTeamPanel(state: TeamPanelState, options: TeamPanelOptions) {
  const { panels, info, need, adding, listed, actionsFor, compareFooter, onNote } = options;
  const { frame, show, setPanel, isDoubleTap } = panels;

  if (state.kind === 'look') {
    const { text, scrollTop, back } = state;
    const { chosen } = readSearch(text);
    return (
      <PanelFrame
        {...frame}
        isTall
        title={chosen.length > 0 ? `Compare with ${chosen.join(' and ')}` : 'Look up a team'}
        contentKey="look"
        onBack={back && (() => show(back))}
      >
        <LookUpPanel
          {...adding}
          text={text}
          onType={typed => setPanel({ kind: 'look', text: typed, back })}
          teams={info.everyone}
          listed={listed}
          scrollTop={scrollTop}
          describe={info.describe}
          onOpen={(teams, listTop) =>
            show({ kind: 'teams', teams, back: { kind: 'look', text, scrollTop: listTop, back } })
          }
        />
      </PanelFrame>
    );
  }

  if (state.kind === 'defenders') {
    const { target, back } = state;
    return (
      <PanelFrame
        {...frame}
        isTall
        title={`Who has defended ${target}?`}
        detail={info.describe(target)}
        contentKey={`defended ${target}`}
        onBack={() => show(back)}
      >
        <DefendersPanel
          {...adding}
          target={target}
          records={defendersOf(info.defense ?? [], target)}
          isAvailable={info.isAvailable}
          statsOf={info.statsOf}
          notes={info.notes}
          describe={info.describe}
          onOpen={team => show({ kind: 'teams', teams: [team], back: state })}
        />
      </PanelFrame>
    );
  }

  const { teams, back } = state;
  const only = teams.length === 1 ? teams[0]! : null;
  return (
    <PanelFrame
      {...frame}
      title={only ? `Team ${only}` : 'Compare teams'}
      detail={only ? info.describe(only) : undefined}
      contentKey={teams.join(' ')}
      isTall={back !== undefined}
      onBack={back && (() => show(back))}
      footer={
        only ? (
          <TeamActions
            actions={actionsFor(only).map(action => ({
              ...action,
              onClick: event => {
                if (!isDoubleTap(event)) action.onClick(event);
              },
            }))}
          />
        ) : (
          compareFooter?.(teams)
        )
      }
    >
      <TeamsPanel
        {...adding}
        teams={teams}
        rows={compareTeams(
          teams.map(team => ({
            team,
            stats: info.statsOf(team),
            // One team has a box to write in instead.
            note: only ? undefined : info.notes[team],
            comments: info.commentsOn(team),
          })),
          need,
          { stats: pickListStats, roles: pickListConfig.roles, defense: info.defense }
        )}
        note={only ? (info.notes[only] ?? '') : ''}
        onNote={onNote}
        statsOf={info.statsOf}
        describe={info.describe}
        onOpen={team => show({ kind: 'teams', teams: [team], back: state })}
        onCompare={() => show({ kind: 'look', text: searchAfter(teams), back: state })}
        onDefenders={
          info.defense ? target => show({ kind: 'defenders', target, back: state }) : undefined
        }
      />
    </PanelFrame>
  );
}
