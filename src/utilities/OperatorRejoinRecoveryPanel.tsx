import { RotateCcw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/core/components/ui/badge';
import { Button } from '@/core/components/ui/button';
import { CardContent } from '@/core/components/ui/card';
import { OperatorCard } from './OperatorCard';
import { Label } from '@/core/components/ui/label';
import { OperatorSelect } from './OperatorSelect';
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
    <OperatorCard
      icon={ShieldCheck}
      title="Review work after a scout rejoins"
      description="If a scout kept working after their device lost access, check their entries before adding them to the team’s records."
    >
      <CardContent className="flex flex-col gap-4">
        {!cleanupAuthorityReady ? (
          <p className="text-sm text-muted-foreground">
            Check Device permissions before reviewing entries.
          </p>
        ) : state.rejoinBatches.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            You’re all caught up. No entries need review.
          </p>
        ) : (
          <div className="grid gap-2">
            <Label htmlFor="operator-rejoin-batch">Work to review</Label>
            <OperatorSelect
              id="operator-rejoin-batch"
              sheetTitle="Work to review"
              value={state.selectedRejoinBatchId}
              placeholder="Choose work to review"
              disabled={busy || !cleanupAuthorityReady}
              onValueChange={actions.onSelectedRejoinBatchIdChange}
              options={state.rejoinBatches.map(batch => ({
                value: batch.batchId,
                label: `${batch.submittedByDisplayName} / ${batch.entryCount} entries / ${formatBatchStatus(batch.status)}`,
              }))}
            />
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
    </OperatorCard>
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
        Submitted by {preview.submittedByDisplayName} after access was removed from{' '}
        {preview.revokedDeviceDisplayName}.
      </p>
      <p className="text-sm" role="status">
        {pending.length} pending · {conflicts.length} conflicts ·{' '}
        {preview.entries.filter(entry => entry.entryStatus === 'held').length} held ·{' '}
        {preview.entries.filter(entry => entry.entryStatus === 'imported').length} imported
      </p>
      <p className="text-sm text-muted-foreground">
        Choose up to 5 entries. If two versions disagree, compare them one at a time before
        approving. You can save any entry for later.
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
          Combine selected entries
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
          Save selected entries for later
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
          Compare the team’s version with the scout’s version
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
            Use the scout’s version
          </Button>
        )}
        {entry.entryStatus === 'pending' && entry.previewStatus !== 'manual-conflict' && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => onApprove('smart-merge')}
            aria-label={`Combine changes for recovery entry ${entry.documentId}`}
          >
            Combine changes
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
            Save for later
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
            Review again
          </Button>
        )}
        {entry.entryStatus === 'imported' && <Badge>Added to team records</Badge>}
      </div>
    </article>
  );
}

function formatBatchStatus(status: 'pending' | 'partially-reviewed' | 'completed'): string {
  return status.replace('-', ' ');
}

function formatPreviewStatus(status: OperatorRejoinPreviewEntry['previewStatus']): string {
  if (status === 'manual-conflict') return 'Versions disagree';
  if (status === 'no-change') return 'Already matches';
  return 'Can combine';
}
