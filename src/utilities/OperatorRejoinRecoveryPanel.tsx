import { RotateCcw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/core/components/ui/badge';
import { Button } from '@/core/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/core/components/ui/card';
import { Label } from '@/core/components/ui/label';
import type {
  OperatorDatasetWorkspaceActions,
  OperatorDatasetWorkspaceState,
  OperatorRejoinPreviewEntry,
  OperatorRejoinPreview,
} from './operatorWorkspaceTypes';

export function OperatorRejoinRecoveryPanel({
  state,
  actions,
}: {
  state: OperatorDatasetWorkspaceState;
  actions: Pick<
    OperatorDatasetWorkspaceActions,
    'onSelectedRejoinBatchIdChange' | 'onReviewRejoinEntries' | 'onReconsiderHeldRejoinEntry'
  >;
}) {
  const busy = Boolean(state.busyAction);
  const cleanupAuthorityReady = Boolean(
    state.activeDataset &&
    state.cleanupAuthority.state === 'ready' &&
    state.cleanupAuthority.datasetId === state.activeDataset.datasetId
  );

  return (
    <Card className="rounded-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-xl">
          <ShieldCheck className="size-5" />
          Pending rejoin recovery
        </CardTitle>
        <CardDescription>
          Review post-revocation work separately before it can enter canonical shared state.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!cleanupAuthorityReady ? (
          <p className="text-sm text-muted-foreground">
            Provision this browser as a Cleanup-capable joined device before loading or reviewing
            recovery batches.
          </p>
        ) : state.rejoinBatches.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No rejoin recovery batches are awaiting operator review.
          </p>
        ) : (
          <div className="grid gap-2">
            <Label htmlFor="operator-rejoin-batch">Pending rejoin recovery batch</Label>
            <select
              id="operator-rejoin-batch"
              className="border-input bg-background h-9 rounded-md border px-3 text-sm"
              value={state.selectedRejoinBatchId}
              disabled={busy || !cleanupAuthorityReady}
              onChange={event => actions.onSelectedRejoinBatchIdChange(event.target.value)}
            >
              {state.rejoinBatches.map(batch => (
                <option key={batch.batchId} value={batch.batchId}>
                  {batch.submittedByDisplayName} / {batch.entryCount} entries /{' '}
                  {formatBatchStatus(batch.status)}
                </option>
              ))}
            </select>
          </div>
        )}

        {state.rejoinPreview && (
          <RecoveryBatchReview
            key={`${state.activeDataset?.datasetId}:${state.rejoinPreview.batchId}`}
            preview={state.rejoinPreview}
            busy={busy || !cleanupAuthorityReady}
            actions={actions}
          />
        )}
      </CardContent>
    </Card>
  );
}

function RecoveryBatchReview({
  preview,
  busy,
  actions,
}: {
  preview: OperatorRejoinPreview;
  busy: boolean;
  actions: Pick<
    OperatorDatasetWorkspaceActions,
    'onReviewRejoinEntries' | 'onReconsiderHeldRejoinEntry'
  >;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const pending = preview.entries.filter(entry => entry.entryStatus === 'pending');
  const selected = pending.filter(entry => selectedIds.includes(entry.entryId));
  const conflicts = pending.filter(entry => entry.previewStatus === 'manual-conflict');
  const canApproveSelected =
    selected.length > 0 && selected.every(entry => entry.previewStatus !== 'manual-conflict');
  return (
    <section className="space-y-4" aria-label="Selected rejoin recovery preview">
      <p className="text-sm text-muted-foreground">
        Submitted by {preview.submittedByDisplayName} after revocation of{' '}
        {preview.revokedDeviceDisplayName}.
      </p>
      <p className="text-sm" role="status">
        {pending.length} pending · {conflicts.length} conflicts ·{' '}
        {preview.entries.filter(entry => entry.entryStatus === 'held').length} held ·{' '}
        {preview.entries.filter(entry => entry.entryStatus === 'imported').length} imported
      </p>
      <p className="text-sm text-muted-foreground">
        Select up to 5 entries for a batch decision. Conflicts need an individual comparison before
        approval; they can be held together with other selected entries.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy || pending.length === 0}
          onClick={() => setSelectedIds(pending.slice(0, 5).map(entry => entry.entryId))}
        >
          Select pending entries
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy || selected.length === 0}
          onClick={() => setSelectedIds([])}
        >
          Clear selection
        </Button>
        <Button
          type="button"
          disabled={busy || !canApproveSelected}
          onClick={() =>
            actions.onReviewRejoinEntries(
              selected.map(entry => ({
                entryId: entry.entryId,
                action: 'approve',
                resolution: 'smart-merge',
              }))
            )
          }
        >
          Approve selected smart merges
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy || selected.length === 0}
          onClick={() =>
            actions.onReviewRejoinEntries(
              selected.map(entry => ({
                entryId: entry.entryId,
                action: 'hold',
              }))
            )
          }
        >
          Hold selected entries
        </Button>
      </div>
      {preview.entries.map(entry => (
        <div key={entry.entryId} className="space-y-2">
          {entry.entryStatus === 'pending' && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                aria-label={`Select recovery entry ${entry.documentId}`}
                checked={selectedIds.includes(entry.entryId)}
                disabled={busy || (selected.length >= 5 && !selectedIds.includes(entry.entryId))}
                onChange={event =>
                  setSelectedIds(current =>
                    event.target.checked
                      ? [...current, entry.entryId]
                      : current.filter(id => id !== entry.entryId)
                  )
                }
              />
              Select {entry.documentId}
            </label>
          )}
          <RecoveryEntry
            entry={entry}
            busy={busy}
            onApprove={resolution =>
              actions.onReviewRejoinEntries([
                {
                  entryId: entry.entryId,
                  action: 'approve',
                  resolution,
                },
              ])
            }
            onHold={() =>
              actions.onReviewRejoinEntries([{ entryId: entry.entryId, action: 'hold' }])
            }
            onReconsider={() => actions.onReconsiderHeldRejoinEntry(entry.entryId)}
          />
        </div>
      ))}
    </section>
  );
}

function RecoveryEntry({
  entry,
  busy,
  onApprove,
  onHold,
  onReconsider,
}: {
  entry: OperatorRejoinPreviewEntry;
  busy: boolean;
  onApprove(resolution: 'smart-merge' | 'use-submitted'): void;
  onHold(): void;
  onReconsider(): void;
}) {
  return (
    <article className="flex flex-col gap-3 rounded-md border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="font-medium">{entry.documentId}</h4>
          <p className="font-mono text-xs text-muted-foreground">{entry.documentType}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline">{formatPreviewStatus(entry.previewStatus)}</Badge>
          <Badge variant={entry.entryStatus === 'held' ? 'destructive' : 'secondary'}>
            {entry.entryStatus}
          </Badge>
        </div>
      </div>
      {entry.conflictReason && <p className="text-sm text-destructive">{entry.conflictReason}</p>}
      <details className="text-xs">
        <summary className="cursor-pointer font-medium">
          Compare canonical and submitted data
        </summary>
        <div className="mt-2 grid gap-2 lg:grid-cols-2">
          <pre className="max-h-56 overflow-auto rounded bg-muted p-2">
            {JSON.stringify(entry.canonicalPayload ?? null, null, 2)}
          </pre>
          <pre className="max-h-56 overflow-auto rounded bg-muted p-2">
            {JSON.stringify(entry.submittedPayload, null, 2)}
          </pre>
        </div>
      </details>
      <div className="flex flex-wrap gap-2">
        {entry.entryStatus === 'pending' && entry.previewStatus === 'manual-conflict' && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => onApprove('use-submitted')}
            aria-label={`Approve submitted recovery entry ${entry.documentId}`}
          >
            Use submitted version
          </Button>
        )}
        {entry.entryStatus === 'pending' && entry.previewStatus !== 'manual-conflict' && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => onApprove('smart-merge')}
            aria-label={`Approve smart merge for recovery entry ${entry.documentId}`}
          >
            Approve smart merge
          </Button>
        )}
        {entry.entryStatus === 'pending' && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onHold}
            aria-label={`Hold recovery entry ${entry.documentId}`}
          >
            Hold entry
          </Button>
        )}
        {entry.entryStatus === 'held' && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onReconsider}
            aria-label={`Reconsider held recovery entry ${entry.documentId}`}
          >
            <RotateCcw />
            Reconsider held entry
          </Button>
        )}
        {entry.entryStatus === 'imported' && <Badge>Imported into canonical state</Badge>}
      </div>
    </article>
  );
}

function formatBatchStatus(status: 'pending' | 'partially-reviewed' | 'completed'): string {
  return status.replace('-', ' ');
}

function formatPreviewStatus(status: OperatorRejoinPreviewEntry['previewStatus']): string {
  if (status === 'manual-conflict') return 'Manual conflict';
  if (status === 'no-change') return 'No canonical change';
  return 'Smart merge';
}
