import { useState } from 'react';
import { Button } from '@/core/components/ui/button';
import { backupMessage } from '@/core/sync/browserBackup';
import type { CanonicalSyncDocument, RestoreReview, RestoreReviews } from '@/core/sync/types';

function ReviewRecord({ title, record }: { title: string; record: CanonicalSyncDocument }) {
  return (
    <div className="min-w-0 space-y-1">
      <h5 className="font-medium">{title}</h5>
      <p className="text-xs text-muted-foreground">
        {record.scopeKey && record.scopeKey + ' · '}Revision {record.revision} ·{' '}
        {new Date(record.updatedAt).toLocaleString()}
      </p>
      {record.tombstone ? (
        <p className="rounded bg-muted p-2">Remove this record</p>
      ) : (
        <pre className="max-h-60 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap break-all">
          {JSON.stringify(record.payload, null, 2)}
        </pre>
      )}
    </div>
  );
}

export function RestoreReviewPanel({
  datasetId,
  client,
  disabled = false,
}: {
  datasetId: string;
  client: () => RestoreReviews | undefined;
  disabled?: boolean;
}) {
  const [items, setItems] = useState<RestoreReview[]>();
  const [confirm, setConfirm] = useState<{ item: RestoreReview; decision: 'accept' | 'reject' }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  async function run(action?: typeof confirm) {
    if (busy || disabled) return;
    setBusy(true);
    setError('');
    setNotice('');
    setConfirm(undefined);
    try {
      const reviews = client();
      if (!reviews) throw new Error('Review is unavailable for this connection.');
      if (action) {
        await reviews.decide(action.item, action.decision);
        setNotice(
          action.decision === 'accept' ? 'Submitted change applied.' : 'Current record kept.'
        );
      }
      setItems(await reviews.list(datasetId));
    } catch (e) {
      setItems(undefined);
      setError(backupMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3 border-t pt-4 text-sm">
      <h3 className="font-semibold">Review restore conflicts</h3>
      <p>
        Compare reports and profile changes submitted during a restore or saved offline. Your
        decision affects the entire team.
      </p>
      <Button type="button" variant="outline" disabled={busy || disabled} onClick={() => run()}>
        {busy ? 'Checking…' : items ? 'Refresh pending edits' : 'Check pending edits'}
      </Button>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {items?.length === 0 && <p>No pending edits.</p>}
      {items?.map(item => (
        <article key={item.group + '/' + item.id} className="space-y-3 rounded-md border p-3">
          <h4 className="font-medium break-all">
            {item.proposed.documentType} · {item.proposed.documentId}
          </h4>
          <div className="grid gap-3 md:grid-cols-2">
            <ReviewRecord title="Current team record" record={item.current} />
            <ReviewRecord
              title={item.group === 'offline' ? 'Offline submission' : 'Submitted during restore'}
              record={item.proposed}
            />
          </div>
          {item.invalid && (
            <p role="alert">
              This edit failed validation. Keep the current record and ask the scout to resubmit.
            </p>
          )}
          {confirm?.item === item ? (
            <div className="space-y-2">
              <p>
                {confirm.decision === 'reject'
                  ? 'Reject this edit and keep the current record?'
                  : item.proposed.tombstone
                    ? 'Remove this record for everyone?'
                    : 'Replace the current team record with this edit?'}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="destructive"
                  disabled={busy || disabled}
                  onClick={() => run(confirm)}
                >
                  {confirm.decision === 'reject'
                    ? 'Confirm rejection'
                    : item.proposed.tombstone
                      ? 'Confirm deletion'
                      : 'Confirm replacement'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setConfirm(undefined)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={busy || disabled || item.invalid}
                onClick={() => setConfirm({ item, decision: 'accept' })}
              >
                {item.proposed.tombstone ? 'Use submitted deletion' : 'Use submitted edit'}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy || disabled}
                onClick={() => setConfirm({ item, decision: 'reject' })}
              >
                Keep current record
              </Button>
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
