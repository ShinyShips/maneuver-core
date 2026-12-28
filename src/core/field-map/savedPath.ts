import type { PathWaypoint } from './types';

/** The actions that were recorded on the field map. Plain button presses have no position. */
export const positionedActions = (actions: unknown): PathWaypoint[] =>
  Array.isArray(actions)
    ? actions.filter(
        (action): action is PathWaypoint =>
          typeof action?.position?.x === 'number' && typeof action.position.y === 'number'
      )
    : [];
