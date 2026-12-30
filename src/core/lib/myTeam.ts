const KEY = 'myTeamNumber';

/** This device's team. Null if they'd rather not say, and undefined if nobody has asked yet. */
export function loadMyTeam(): number | null | undefined {
  const saved = localStorage.getItem(KEY);
  return saved === null ? undefined : Number(saved) || null;
}

export const saveMyTeam = (team: number | null) => localStorage.setItem(KEY, String(team ?? ''));
