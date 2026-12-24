import { useEffect, useState } from 'react';
import { loadPreservedEdits, preservedEditsChanged } from '@/core/sync/browserRestoreEdits';

export function PreservedRestoreEdits({
  datasetId,
  deviceId,
}: {
  datasetId: string;
  deviceId: string;
}) {
  const load = () => loadPreservedEdits(datasetId, deviceId);
  const [edits, setEdits] = useState(load);
  useEffect(() => {
    const update = () => setEdits(loadPreservedEdits(datasetId, deviceId));
    window.addEventListener(preservedEditsChanged, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(preservedEditsChanged, update);
      window.removeEventListener('storage', update);
    };
  }, [datasetId, deviceId]);
  if (!edits.length) return null;
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4 text-sm">
      <h3 className="font-semibold">Offline edits saved on this device</h3>
      <p>
        A team cleanup or restore affected these records. Compare the copies with your team lead before
        reapplying any changes. Keep this browser’s data until review is complete.
      </p>
      {edits.map(edit => (
        <details key={edit.token}>
          <summary className="cursor-pointer break-all">
            {edit.documentType} · {edit.documentId} · Sync {edit.cursor} ·{' '}
            {edit.sent ? 'Sent for review' : 'Waiting for sync'}
          </summary>
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            {[
              ['Your offline edit', edit.local],
              ['Team record', edit.restored],
            ].map(([label, record]) => (
              <div className="min-w-0" key={String(label)}>
                <strong>{String(label)}</strong>
                <pre className="max-h-60 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap break-all">
                  {record === null ? 'Removed' : JSON.stringify(record, null, 2)}
                </pre>
              </div>
            ))}
          </div>
        </details>
      ))}
    </section>
  );
}
