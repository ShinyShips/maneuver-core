import { useState } from 'react';
import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import { BackupSummary } from '@/core/components/remote-sync/BackupDownload';
import { backupMessage, parseBackup, type BrowserBackup } from '@/core/sync/browserBackup';
import { assertPortableDatasetSnapshotByteLength } from '@/core/sync/portableDatasetSnapshot';

type ImportItem = {
  datasetId: string;
  displayName: string;
  createdAt: number;
  discarding: boolean;
};
export interface ImportRecovery {
  pendingImports(): Promise<ImportItem[]>;
  discardImport(datasetId: string): Promise<void>;
}
export function CreateFromBackup({
  destination,
  recovery,
  busy,
  onCancel,
  onCreate,
}: {
  destination: string;
  recovery?: ImportRecovery;
  busy: boolean;
  onCancel(): void;
  onCreate(file: BrowserBackup, resumeImportId?: string): void;
}) {
  const [items, setItems] = useState<ImportItem[]>();
  const [resume, setResume] = useState<ImportItem>();
  async function check(discard?: string) {
    if (!recovery) return;
    setReading(true);
    setError('');
    setResume(undefined);
    setItems(undefined);
    try {
      if (discard) await recovery.discardImport(discard);
      setItems(await recovery.pendingImports());
    } catch (e) {
      setError(backupMessage(e));
    } finally {
      setReading(false);
    }
  }
  const [file, setFile] = useState<BrowserBackup>();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  async function select(input: File) {
    setReading(true);
    setFile(undefined);
    setError('');
    try {
      assertPortableDatasetSnapshotByteLength(input.size);
      setFile(parseBackup(await input.text()));
    } catch (e) {
      setError(backupMessage(e));
    } finally {
      setReading(false);
    }
  }
  return (
    <section className="grid content-start gap-4 text-sm">
      <h3 className="font-semibold">Create from backup</h3>
      <p>
        This will create a separate team space in{' '}
        <strong className="break-all">{destination}</strong>. Existing spaces stay unchanged.
      </p>
      {recovery && !file && (
        <>
          <Button
            type="button"
            variant="outline"
            disabled={busy || reading}
            onClick={() => void check()}
          >
            Check unfinished imports
          </Button>
          {items?.length === 0 && <p>No unfinished imports.</p>}
          {items?.map(item => (
            <div key={item.datasetId} className="flex flex-wrap items-center gap-2">
              <span>
                {item.displayName} · {new Date(item.createdAt).toLocaleString()} ·{' '}
                {item.datasetId.slice(-6)}
              </span>
              {!item.discarding && (
                <Button type="button" disabled={busy || reading} onClick={() => setResume(item)}>
                  Resume import
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={busy || reading}
                onClick={() => void check(item.datasetId)}
              >
                {item.discarding ? 'Finish cleanup' : 'Discard unfinished import'}
              </Button>
            </div>
          ))}
        </>
      )}
      {resume && (
        <p>
          Resuming {resume.displayName} · {resume.datasetId.slice(-6)}. Select the original file to
          rebuild the unfinished space.
        </p>
      )}
      <label className="grid gap-2">
        Select a browser backup
        <Input
          type="file"
          accept=".json,application/json"
          disabled={busy || reading}
          onChange={event => {
            const input = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (input) void select(input);
          }}
        />
      </label>
      {reading && <p role="status">Checking import…</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {file && (
        <>
          <BackupSummary file={file} />
          <p>
            Your signed-in account will own the new space. Scouts must join with the new invite.
            Previous invites, devices and permissions won’t transfer.
          </p>
          <Button type="button" disabled={busy} onClick={() => onCreate(file, resume?.datasetId)}>
            {busy
              ? 'Importing team records…'
              : resume
                ? 'Finish import and get QR code'
                : 'Create new space and get QR code'}
          </Button>
        </>
      )}
      <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
        Cancel import
      </Button>
    </section>
  );
}
