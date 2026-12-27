import { useElementSize } from '@/core/field-map/useFieldSize';
import { arrangeField } from '@/core/lib/fieldLayout';
import { useRef, type ReactNode } from 'react';

const GRIDS = {
  beside: { areas: '"tabs tabs" "stats stats" "tools field"', columns: 'auto minmax(0, 1fr)' },
  above: { areas: '"tabs" "tools" "stats" "field"', columns: 'minmax(0, 1fr)' },
  sharedRow: { areas: '"tabs tools" "stats stats" "field field"', columns: 'auto minmax(0, 1fr)' },
};

interface FieldWorkspaceProps {
  aspectRatio: number;
  isUpright: boolean;
  /** Full screen only. */
  phaseTabs?: ReactNode;
  /** Full screen only, and shown only where they fit without making the field smaller. */
  stats?: { menu: ReactNode; bar: ReactNode };
  /** Beside the phase tabs. */
  playback?: ReactNode;
  tools: (isRow: boolean) => ReactNode;
  field: ReactNode;
}

/** Puts the tools beside or above the field, whichever leaves the larger field. */
export function FieldWorkspace({
  aspectRatio,
  isUpright,
  phaseTabs,
  stats,
  playback,
  tools,
  field,
}: FieldWorkspaceProps) {
  const ref = useRef<HTMLDivElement>(null);
  const size = useElementSize(ref);
  const { tools: place, hasStats } = arrangeField({
    ...size,
    aspectRatio,
    isUpright,
    hasPhaseTabs: phaseTabs !== undefined,
  });
  const { areas, columns } = GRIDS[place];
  const rows = areas.split('" "').map(row => (row.includes('field') ? 'minmax(0, 1fr)' : 'auto'));

  return (
    <div
      ref={ref}
      className="grid min-h-0 w-full flex-1 gap-x-2"
      style={{
        gridTemplateAreas: areas,
        gridTemplateColumns: columns,
        gridTemplateRows: rows.join(' '),
      }}
    >
      <div
        style={{ gridArea: 'tabs' }}
        className={phaseTabs ? 'flex items-center gap-2 pb-2' : undefined}
      >
        {phaseTabs}
        {hasStats && stats?.menu}
        {playback}
      </div>
      <div style={{ gridArea: 'stats' }} className="min-w-0">
        {hasStats && stats && <div className="pb-2">{stats.bar}</div>}
      </div>
      <div
        style={{ gridArea: 'tools' }}
        className={place === 'beside' ? 'flex min-h-0 items-center' : 'min-w-0 pb-2'}
      >
        {tools(place !== 'beside')}
      </div>
      <div style={{ gridArea: 'field' }} className="flex min-h-0 min-w-0">
        {field}
      </div>
    </div>
  );
}
