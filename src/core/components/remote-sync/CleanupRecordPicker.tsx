import { useState, useEffect, useRef } from 'react';
import { Search, X } from 'lucide-react';
import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import { Label } from '@/core/components/ui/label';
import { eventDisplayName } from '@/core/data/eventCatalog';
import type { CanonicalSyncDocument, LoadCleanupRecords } from '@/core/sync/types';
import { ManagementSelect } from './ManagementSelect';

const kinds = {
  'match-scouting-entry': 'Match reports',
  'pit-scouting-entry': 'Pit reports',
  'scout-profile': 'Scout profiles',
};

function describe(doc: CanonicalSyncDocument) {
  const payload = doc.payload as Record<string, unknown> | null;
  const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
  const event = doc.scopeKey || text(payload?.eventKey);
  const team = text(payload?.teamNumber);
  const match = text(payload?.matchNumber);
  const matchKey = text(payload?.matchKey);
  const name = text((payload?.scout as { name?: unknown })?.name) || text(payload?.scoutName);
  const type = doc.documentType;
  const title =
    type === 'scout-profile'
      ? 'Scout profile · ' + (name || doc.documentId)
      : [
          team && 'Team ' + team,
          type === 'pit-scouting-entry' ? 'Pit report' : match ? 'Match ' + match : 'Match report',
          matchKey,
          text(payload?.allianceColor),
        ]
          .filter(Boolean)
          .join(' · ');
  const detail = [
    event && eventDisplayName(event),
    type !== 'scout-profile' && name,
    new Date(doc.updatedAt).toLocaleString(),
  ]
    .filter(Boolean)
    .join(' · ');
  const key = type + '|' + doc.documentId;
  return {
    key,
    type,
    title,
    detail,
    search: [title, detail, event, doc.documentId].join(' ').toLowerCase(),
  };
}

type Row = ReturnType<typeof describe>;

export function CleanupRecordPicker({
  datasetId,
  load,
  busy,
  value,
  change,
}: {
  datasetId: string;
  load: LoadCleanupRecords;
  busy: boolean;
  value: string;
  change: (value: string) => void;
}) {
  const [rows, setRows] = useState<Row[]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(30);
  // Changes made outside the picker are confirmed deletions. Manual deselection
  // updates this ref in toggle so those records remain available.
  const previousSelection = useRef<string[]>([]);
  useEffect(() => {
    const remaining = value ? value.split('\n') : [];
    const keep = new Set(remaining);
    const removed = new Set(previousSelection.current.filter(key => !keep.has(key)));
    if (removed.size) setRows(current => current?.filter(row => !removed.has(row.key)));
    previousSelection.current = remaining;
  }, [value]);

  async function browse() {
    setLoading(true);
    setError('');
    try {
      const docs = await load(datasetId);
      const active = docs.filter(
        d =>
          !d.tombstone &&
          d.datasetId === datasetId &&
          d.documentId.trim() === d.documentId &&
          !/[\r\n]/.test(d.documentId)
      );
      setRows(active.sort((a, b) => b.updatedAt - a.updatedAt).map(describe));
      setLimit(30);
    } catch {
      setError('Could not load team records. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }

  const keys = value ? value.split('\n') : [];
  const selected = rows?.filter(row => keys.includes(row.key)) ?? [];
  const terms = search.trim().toLowerCase().split(/\s+/);
  const matches =
    rows?.filter(
      row =>
        (filter === 'all' || row.type === filter) && terms.every(term => row.search.includes(term))
    ) ?? [];
  function toggle(key: string) {
    const next = keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key];
    previousSelection.current = next;
    change(next.join('\n'));
  }
  return (
    <div className="space-y-3">
      {!keys.length && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          disabled={busy || loading}
          onClick={() => void browse()}
        >
          <Search />
          {loading ? 'Loading records…' : rows ? 'Refresh records' : 'Browse records'}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {rows &&
        (rows.length === 0 ? (
          <p className="text-sm">No shared records to delete.</p>
        ) : (
          <>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="cleanup-kind">Record type</Label>
                <ManagementSelect
                  id="cleanup-kind"
                  placeholder="All records"
                  disabled={busy || loading}
                  value={filter}
                  onValueChange={v => {
                    setFilter(v);
                    setLimit(30);
                  }}
                  options={[
                    { value: 'all', label: 'All records' },
                    ...Object.entries(kinds).map(([value, label]) => ({ value, label })),
                  ]}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="cleanup-search">Search team records</Label>
                <Input
                  id="cleanup-search"
                  type="search"
                  placeholder="Team, event, match or scout"
                  value={search}
                  onChange={e => {
                    setSearch(e.target.value);
                    setLimit(30);
                  }}
                />
              </div>
            </div>
            <p className="text-sm text-muted-foreground" role="status">
              {matches.length} matching · {keys.length} selected
            </p>
            {!matches.length ? (
              <p className="text-sm">No matches. Try a different search or record type.</p>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y rounded-md border">
                {matches.slice(0, limit).map(row => (
                  <label
                    key={row.key}
                    className="flex items-start gap-3 p-3 text-sm hover:bg-muted has-checked:bg-muted"
                  >
                    <input
                      type="checkbox"
                      className="mt-1 size-4 shrink-0"
                      checked={keys.includes(row.key)}
                      disabled={busy || loading}
                      onChange={() => toggle(row.key)}
                    />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <strong className="block">{row.title}</strong>
                      <span className="text-muted-foreground">{row.detail}</span>
                    </span>
                  </label>
                ))}
                {matches.length > limit && (
                  <Button
                    type="button"
                    className="w-full"
                    variant="ghost"
                    onClick={() => setLimit(n => n + 30)}
                  >
                    Show more records
                  </Button>
                )}
              </div>
            )}
            {selected.length > 0 && (
              <section className="max-h-64 overflow-y-auto rounded-md border p-3 text-sm">
                <h4 className="font-semibold">Selected for deletion ({keys.length})</h4>
                {selected.map(row => (
                  <div key={row.key} className="flex items-center justify-between gap-2 py-1">
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      {row.title}
                      <div className="text-muted-foreground">{row.detail}</div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={busy}
                      aria-label={'Remove ' + row.title + ' from selection'}
                      onClick={() => toggle(row.key)}
                    >
                      <X />
                    </Button>
                  </div>
                ))}
              </section>
            )}
          </>
        ))}
    </div>
  );
}
