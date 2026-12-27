import type { MatchType } from './matchKeys';

/** Scouting a match again from Match Validation. It never changes the scout's own current match. */
export interface RescoutState {
  isRescout: true;
  matchNumber: string;
  matchType: MatchType;
  alliance: 'red' | 'blue';
  eventKey: string;
  /** One team, or a whole alliance one after the other. */
  teams: string[];
  currentTeamIndex: number;
}

/** What Game Start and the scoring pages hand to each other. */
export interface ScoutingFlowState {
  inputs?: { isPractice?: boolean };
  rescout?: RescoutState;
}

/** Where to go once a match is submitted, from whichever page is the last one. */
export function afterSubmit(state: ScoutingFlowState | null | undefined): {
  to: string;
  state?: { rescout?: RescoutState; isPractice?: boolean };
} {
  const rescout = state?.rescout;
  if (rescout?.isRescout) {
    const currentTeamIndex = rescout.currentTeamIndex + 1;
    return currentTeamIndex < rescout.teams.length
      ? { to: '/game-start', state: { rescout: { ...rescout, currentTeamIndex } } }
      : { to: '/match-validation' };
  }
  return state?.inputs?.isPractice
    ? { to: '/game-start', state: { isPractice: true } }
    : { to: '/game-start' };
}
