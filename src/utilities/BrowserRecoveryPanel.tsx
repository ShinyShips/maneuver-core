import { RestoreReviewPanel } from '@/core/components/remote-sync/RestoreReviewPanel';
import { useState } from 'react';
import { HardDrive } from 'lucide-react';
import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import { BackupDownload, BackupSummary } from '@/core/components/remote-sync/BackupDownload';
import {
  backupMessage,
  parseBackup,
  downloadBackup,
  type BrowserBackup,
} from '@/core/sync/browserBackup';
import { assertPortableDatasetSnapshotByteLength } from '@/core/sync/portableDatasetSnapshot';
import {
  checkDestination,
  prepareRestore,
  type BrowserRestoreStore,
  type UnfinishedRestore,
  backupDigest,
} from '@/core/sync/browserRestore';
import { OperatorCard } from './OperatorCard';

type Session = Awaited<ReturnType<typeof prepareRestore>>;
export function BrowserRecoveryPanel({
  store,
  target,
  disabled,
  refresh,
}: {
  store: BrowserRestoreStore;
  target: { datasetId: string; displayName: string };
  disabled: boolean;
  refresh(): void;
}) {
  const [file, setFile] = useState<BrowserBackup>();
  const [attempts, setAttempts] = useState<UnfinishedRestore[]>();
  const [resume, setResume] = useState<UnfinishedRestore>();
  const [session, setSession] = useState<Session>();
  const [name, setName] = useState('');
  const [decision, setDecision] = useState<'saved' | 'emergency'>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const blocked = disabled || !!busy;
  function clear() {
    setResume(undefined);
    setSession(undefined);
    setFile(undefined);
    setName('');
    setDecision(undefined);
    setError('');
    setStatus('');
  }
  async function run(message: string, action: () => Promise<void>) {
    if (blocked) return;
    setError('');
    setStatus('');
    setBusy(message);
    try {
      await action();
    } catch (e) {
      setError(backupMessage(e));
    } finally {
      setBusy('');
    }
  }
  function preview(input: File) {
    clear();
    setResume(resume);
    return run('Checking file…', async () => {
      assertPortableDatasetSnapshotByteLength(input.size);
      const parsed = parseBackup(await input.text());
      checkDestination(store, target, parsed);
      if (resume && (await backupDigest(parsed)) !== resume.digest)
        throw new Error('Choose the original file for this restore.');
      setFile(parsed);
    });
  }
  function safety(attempt: Session) {
    setDecision(undefined);
    downloadBackup(attempt.safety, true);
    setStatus('Check your downloads for the safety backup before continuing.');
  }
  return (
    <OperatorCard
      title="Backup & Restore"
      icon={HardDrive}
      description="Save the shared data for this space or restore it from a browser backup."
    >
      <div className="space-y-5 px-4 text-sm md:px-6">
        <BackupDownload
          capture={() => store.capture(target.datasetId)}
          disabled={blocked || !!session}
        />
        <section className="space-y-3 border-t pt-4">
          <h3 className="font-semibold">Restore from backup</h3>
          {!session && !file && store.unfinished && store.discard && (
            <div className="grid gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={blocked}
                onClick={() =>
                  run('Checking unfinished restores…', async () => {
                    clear();
                    setAttempts(await store.unfinished!(target.datasetId));
                  })
                }
              >
                Check unfinished restores
              </Button>
              {attempts?.length === 0 && <p>No unfinished restores.</p>}
              {attempts?.map(item => (
                <div key={item.id} className="flex flex-wrap items-center gap-2">
                  <span>
                    {item.snapshotLabel} · {item.state} · {item.id.slice(-6)}
                  </span>
                  {item.digest && item.state !== 'abandoned' && (
                    <Button
                      type="button"
                      disabled={blocked}
                      onClick={() => {
                        clear();
                        setResume(item);
                      }}
                    >
                      Resume restore
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={blocked}
                    onClick={() =>
                      run('Removing staged records…', async () => {
                        await store.discard!(item);
                        clear();
                        setAttempts(await store.unfinished!(target.datasetId));
                        setStatus('Staged records removed. The live space is unchanged.');
                      })
                    }
                  >
                    {item.state === 'abandoned' ? 'Finish cleanup' : 'Discard staged restore'}
                  </Button>
                </div>
              ))}
            </div>
          )}
          {resume && (
            <p>
              Resuming {resume.snapshotLabel} · {resume.id.slice(-6)}. Select the original file and
              confirm a fresh safety download. Reports since the first safety backup will be
              checked.
            </p>
          )}
          {resume && !file && (
            <Button type="button" disabled={blocked} onClick={clear}>
              Cancel resume
            </Button>
          )}
          {!session && (
            <label className="grid gap-2">
              Choose a JSON backup for {target.displayName}
              <Input
                type="file"
                accept=".json,application/json"
                disabled={blocked}
                onChange={event => {
                  const input = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  if (input) void preview(input);
                }}
              />
            </label>
          )}
          {file && (
            <>
              <BackupSummary file={file} />
              <p className="font-medium">
                This will replace records in {target.displayName} across all events. Records missing
                from the file may be removed. Device access stays the same.
              </p>
              {!session ? (
                <div className="grid gap-3">
                  <label className="grid gap-2">
                    Type {target.displayName} exactly to continue
                    <Input
                      autoComplete="off"
                      value={name}
                      disabled={blocked}
                      onChange={e => setName(e.target.value)}
                    />
                  </label>
                  <Button
                    type="button"
                    disabled={blocked || name !== target.displayName}
                    onClick={() =>
                      run('Preparing safety backup…', async () => {
                        const attempt = await prepareRestore(store, target, file, name, resume);
                        setSession(attempt);
                        safety(attempt);
                      })
                    }
                  >
                    Start restore and download safety backup
                  </Button>
                </div>
              ) : (
                <div className="grid gap-3">
                  <p>
                    Safety backup · {new Date(session.safety.snapshot.createdAt).toLocaleString()} ·
                    Sync {session.safety.snapshot.cursor}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={blocked}
                    onClick={() => run('Preparing download…', async () => safety(session))}
                  >
                    Download safety backup again
                  </Button>
                  <label>
                    <input
                      type="checkbox"
                      disabled={blocked}
                      checked={decision === 'saved'}
                      onChange={e => setDecision(e.target.checked ? 'saved' : undefined)}
                    />{' '}
                    I confirmed the safety file was saved.
                  </label>
                  <details
                    onToggle={e => {
                      if (!e.currentTarget.open && decision === 'emergency') setDecision(undefined);
                    }}
                  >
                    <summary className="cursor-pointer">Unable to save the safety file?</summary>
                    <p className="my-2 text-destructive">
                      Without this copy, you may permanently lose the current team records. Use only
                      in an emergency.
                    </p>
                    <label>
                      <input
                        type="checkbox"
                        disabled={blocked}
                        checked={decision === 'emergency'}
                        onChange={e => setDecision(e.target.checked ? 'emergency' : undefined)}
                      />{' '}
                      I accept the risk of restoring without a safety file.
                    </label>
                  </details>
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={blocked || !decision}
                    onClick={() =>
                      decision &&
                      run('Checking new reports and restoring…', async () => {
                        try {
                          await session.commit(decision);
                        } finally {
                          setDecision(undefined);
                          setSession(undefined);
                          setAttempts(undefined);
                          setResume(undefined);
                          setFile(undefined);
                        }
                        clear();
                        setStatus(
                          'Restore completed. Check pending edits below. Devices will receive the changes on their next sync.'
                        );
                        refresh();
                      })
                    }
                  >
                    {decision === 'emergency' ? 'Restore without safety file' : 'Replace team data'}
                  </Button>
                </div>
              )}
              <Button type="button" variant="outline" disabled={blocked} onClick={clear}>
                Cancel
              </Button>
            </>
          )}
          {(busy || status) && <p role="status">{busy || status}</p>}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </section>
        {store.reviews && (
          <RestoreReviewPanel
            datasetId={target.datasetId}
            client={() => store.reviews}
            disabled={blocked || !!session}
          />
        )}
      </div>
    </OperatorCard>
  );
}
