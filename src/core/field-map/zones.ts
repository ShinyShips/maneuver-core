import type { FieldMapConfig, FieldMapPhase, PathWaypoint } from './types';

/** The zone after every action so far. Replaying them all means Undo is always right. */
export const zoneAfter = (
  config: FieldMapConfig,
  phase: FieldMapPhase,
  actions: PathWaypoint[]
): string | null =>
  actions.reduce<string | null>(
    (zone, { element }) =>
      (zone !== null && element && config.elements[element]?.moves?.[zone]) || zone,
    config.phases[phase].startZone
  );
