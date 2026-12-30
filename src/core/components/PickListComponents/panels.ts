/** Every panel on the Pick Lists page. Most can go back to the one before. */
export type Panel =
  | { kind: 'need' | 'options' | 'myTeam' | 'sort' | 'listOptions' }
  | { kind: 'newList'; back?: Panel }
  | { kind: 'look'; text: string; scrollTop?: number; back?: Panel }
  | { kind: 'backups'; text: string; scrollTop?: number; back?: Panel }
  /** One team, or two or three to compare. */
  | { kind: 'teams'; teams: number[]; back?: Panel }
  | { kind: 'defenders'; target: number; back: Panel };

export type TeamPanelState = Extract<Panel, { kind: 'look' | 'teams' | 'defenders' }>;

export const LOOK_UP = { kind: 'look', text: '' } as const satisfies Panel;
