import { useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/core/components/ui/button';
import {
  backupMessage,
  downloadBackup,
  makeBackup,
  type BackupCapture,
  type BrowserBackup,
} from '@/core/sync/browserBackup';

export function BackupSummary({ file }: { file: BrowserBackup }) {
  const { dataset, createdAt, cursor } = file.snapshot;
  return (
    <div className="space-y-1 rounded-md border p-3 text-sm break-words">
      <p className="font-medium">
        {dataset.displayName}
        {dataset.teamNumber ? ' · Team ' + dataset.teamNumber : ''}
        {dataset.season ? ' · ' + dataset.season : ''}
      </p>
      <p>
        {new Date(createdAt).toLocaleString()} · Sync {cursor} · Format {file.formatVersion}
      </p>
      <p>
        {file.counts.matches} match reports · {file.counts.pits} pit reports ·{' '}
        {file.photos.length} robot photos · {file.counts.profiles} scout profiles ·{' '}
        {file.counts.deleted} deletions
      </p>
      <p>Events: {file.events.join(', ') || 'None'}</p>
    </div>
  );
}

export function BackupDownload({
  capture,
  disabled,
}: {
  capture: () => Promise<BackupCapture>;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<BrowserBackup>();
  const [error, setError] = useState('');
  async function save() {
    setBusy(true);
    setError('');
    setFile(undefined);
    try {
      const backup = makeBackup(await capture());
      downloadBackup(backup);
      setFile(backup);
    } catch (e) {
      setError(backupMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3 text-sm">
      <p>
        Includes all events in the team space. Reports still waiting to sync on a device are
        excluded. Anyone with the file can read the team’s data. Keep it private.
      </p>
      <Button type="button" disabled={busy || disabled} onClick={save}>
        <Download />
        {busy ? 'Preparing backup…' : 'Download backup'}
      </Button>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {file && (
        <div role="status" className="space-y-2">
          <p>Download requested. Check that the JSON file was saved.</p>
          <BackupSummary file={file} />
        </div>
      )}
    </div>
  );
}
