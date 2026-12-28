/** Room kept at each end of the field for the player stations, in pixels. */
export const STATION_DEPTH = { flat: 44, upright: 28 };

const GAP = 8;
const TOOL_COLUMN = 80;
/** All nine tools under each other. With less height, they go on both sides of the field. */
const TOOL_COLUMN_HEIGHT = 402;
/** Icons without words. */
const HALF_TOOL_COLUMN = 52;
const TOOL_ROW = 54;
const PHASE_ROW = 44;
/** The phase tabs, playback and tools fit beside each other from this width. */
const SHARED_ROW_WIDTH = 820;
/** With the stats menu there too, they need more. */
const SHARED_ROW_WITH_STATS_WIDTH = 920;
/** The comparison bar puts the alliances beside each other from this width, and stacks them below. */
const WIDE_BAR_WIDTH = 1008;
const BAR = { wide: 100, stacked: 230 };

export interface FieldSpace {
  width: number;
  height: number;
  /** The field image's width divided by its height. */
  aspectRatio: number;
  isUpright: boolean;
  /** Full screen has the phase tabs in the same space. */
  hasPhaseTabs: boolean;
}

export interface FieldArrangement {
  tools: 'beside' | 'bothSides' | 'above' | 'sharedRow';
  /** Full screen has room for the comparison bar without making the field smaller. */
  hasStats: boolean;
}

/** Sets out the tabs, tools and stats around the largest field that fits. */
export function arrangeField({
  width,
  height,
  aspectRatio,
  isUpright,
  hasPhaseTabs,
}: FieldSpace): FieldArrangement {
  /** How long the field can be in this much room. */
  const lengthIn = (roomWidth: number, roomHeight: number) =>
    isUpright
      ? Math.min(roomHeight - 2 * STATION_DEPTH.upright, roomWidth * aspectRatio)
      : Math.min(roomWidth - 2 * STATION_DEPTH.flat, roomHeight * aspectRatio);

  const isShared = hasPhaseTabs && width >= SHARED_ROW_WIDTH;
  const tabs = hasPhaseTabs ? PHASE_ROW + GAP : 0;
  // An upright field leaves room for a whole column. The size is zero until it has been measured.
  const isSplit = (roomHeight: number) =>
    !isUpright && roomHeight > 0 && roomHeight - tabs < TOOL_COLUMN_HEIGHT;
  const lengths = (roomHeight: number) => ({
    beside: lengthIn(
      width - (isSplit(roomHeight) ? 2 * (HALF_TOOL_COLUMN + GAP) : TOOL_COLUMN + GAP),
      roomHeight - tabs
    ),
    above: lengthIn(width, roomHeight - TOOL_ROW - GAP - (isShared ? 0 : tabs)),
  });
  const { beside, above } = lengths(height);
  const isBeside = beside >= above;
  const besideIn = (roomHeight: number) => (isSplit(roomHeight) ? 'bothSides' : 'beside');
  const tools = isBeside ? besideIn(height) : isShared ? 'sharedRow' : 'above';

  if (!hasPhaseTabs) return { tools, hasStats: false };

  const roomWithStats = height - (width >= WIDE_BAR_WIDTH ? BAR.wide : BAR.stacked);
  if (tools === 'sharedRow' && width < SHARED_ROW_WITH_STATS_WIDTH) {
    // The stats menu doesn't fit in that row, so the tools move to one of their own.
    const ownRow = lengthIn(width, roomWithStats - tabs - TOOL_ROW - GAP);
    return ownRow >= above ? { tools: 'above', hasStats: true } : { tools, hasStats: false };
  }
  const withStats = lengths(roomWithStats);
  const hasStats = isBeside ? withStats.beside >= beside : withStats.above >= above;
  return { tools: isBeside && hasStats ? besideIn(roomWithStats) : tools, hasStats };
}
