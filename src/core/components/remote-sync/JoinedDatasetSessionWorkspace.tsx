import { DestructiveAction } from './DestructiveAction';
import { useEffect, useState, type ReactNode } from 'react';
import { CheckCircle2, RefreshCw, Unplug } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from '@/core/components/ui/alert-dialog';
import { Button } from '@/core/components/ui/button';
import { Card, CardContent } from '@/core/components/ui/card';
import { Input } from '@/core/components/ui/input';
import { Label } from '@/core/components/ui/label';
import { Separator } from '@/core/components/ui/separator';
import { useRemoteSyncRuntime } from '@/core/contexts/RemoteSyncRuntimeContext';
import { useRemoteSyncQueueHealth } from '@/core/hooks/useRemoteSyncQueueHealth';
import { SyncEventSelector } from './SyncEventSelector';
import { eventDisplayName } from '@/core/data/eventCatalog';
import { updateEventSyncScope, type EventSyncScopeChangeResult } from '@/core/sync/eventSyncScope';
import { disconnectJoinedRemoteSyncDevice } from '@/core/sync/remoteSyncCleanupWorkflow';
import type { RemoteSyncConnection } from '@/core/sync/remoteSyncConnection';
import {
  loadPendingScoutNameCollisions,
  resolveScoutNameCollision,
} from '@/core/sync/scoutNameCollision';
import { MAX_SCOUT_NAME_LENGTH } from '@/core/sync/canonicalDocumentIdentity';
import { loadSkippedScoutProfiles } from '@/core/sync/skippedScoutProfiles';

export interface JoinedDatasetSessionWorkspaceProps {
  connection: RemoteSyncConnection;
  onDatasetChanged(): Promise<void> | void;
}

export function JoinedDatasetSessionWorkspace({
  connection,
  onDatasetChanged,
}: JoinedDatasetSessionWorkspaceProps) {
  const queueHealth = useRemoteSyncQueueHealth();
  const { state: syncState, runNow } = useRemoteSyncRuntime();
  const [scopeText, setScopeText] = useState(() => formatEventSyncScopeInput(connection));
  const [scopeChange, setScopeChange] = useState<EventSyncScopeChangeResult | null>(null);
  const [scopeError, setScopeError] = useState<string | null>(null);
  const [isSavingScope, setIsSavingScope] = useState(false);
  const [pendingCollisions, setPendingCollisions] = useState(() =>
    loadPendingScoutNameCollisions(connection.datasetId)
  );
  const [skippedProfiles, setSkippedProfiles] = useState(() =>
    loadSkippedScoutProfiles(connection.datasetId)
  );
  const [replacementName, setReplacementName] = useState('');
  const [collisionError, setCollisionError] = useState<string | null>(null);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);

  useEffect(() => {
    const refreshProfiles = () => {
      setPendingCollisions(loadPendingScoutNameCollisions(connection.datasetId));
      setSkippedProfiles(loadSkippedScoutProfiles(connection.datasetId));
    };

    refreshProfiles();
    window.addEventListener('remoteSyncQueueChanged', refreshProfiles);
    return () => window.removeEventListener('remoteSyncQueueChanged', refreshProfiles);
  }, [connection.datasetId]);

  useEffect(() => {
    setScopeText(formatEventSyncScopeInput(connection));
  }, [connection]);

  const handleSyncNow = async () => {
    try {
      const result = await runNow();
      if (result) {
        await onDatasetChanged();
      }
    } catch {
      // The Remote sync runtime owns and exposes its error state.
    }
  };

  const handleScopeUpdate = async (confirmDiscardUnsyncedWrites = false) => {
    setIsSavingScope(true);
    setScopeError(null);

    try {
      const result = await updateEventSyncScope(parseEventKeys(scopeText), {
        confirmation: confirmDiscardUnsyncedWrites ? scopeChange?.confirmation : undefined,
      });
      setScopeChange(result);
    } catch (error) {
      setScopeError(error instanceof Error ? error.message : 'We couldn’t save your event list.');
    } finally {
      setIsSavingScope(false);
    }
  };

  const handleCollisionResolution = async (decision: 'join-existing' | 'use-another-name') => {
    const collision = pendingCollisions[0];
    if (!collision) {
      return;
    }

    setCollisionError(null);
    try {
      await resolveScoutNameCollision(
        decision === 'join-existing'
          ? {
              datasetId: collision.datasetId,
              documentId: collision.documentId,
              decision,
            }
          : {
              datasetId: collision.datasetId,
              documentId: collision.documentId,
              decision,
              replacementName,
            }
      );
      setReplacementName('');
      setPendingCollisions(loadPendingScoutNameCollisions(connection.datasetId));
      await handleSyncNow();
    } catch (error) {
      setCollisionError(
        error instanceof Error ? error.message : 'We couldn’t save your choice. Try again.'
      );
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setDisconnectError(null);
    try {
      await disconnectJoinedRemoteSyncDevice(connection);
    } catch (error) {
      setDisconnectError(
        error instanceof Error
          ? `We couldn’t remove this device’s permission to manage team data. ${error.message}`
          : 'We couldn’t remove this device’s permission to manage team data. Try disconnecting again.'
      );
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <>
      <Card className="rounded-md border-emerald-500/40">
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-4">
            <div className="min-w-0 space-y-3 wrap-anywhere">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="size-5 shrink-0 text-emerald-500" />
                <h2 className="text-lg font-semibold">Connected to {connection.datasetName}</h2>
              </div>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm font-medium [&>dt]:text-muted-foreground">
                <dt>Device</dt>
                <dd>{connection.deviceDisplayName}</dd>
                <dt>Events</dt>
                <dd>
                  {connection.eventSyncScope.mode === 'all' ? (
                    'All events'
                  ) : (
                    <ul className="space-y-1">
                      {connection.eventSyncScope.eventKeys.map(key => (
                        <li key={key}>{eventDisplayName(key)}</li>
                      ))}
                    </ul>
                  )}
                </dd>
                <dt>Unsent</dt>
                <dd
                  className={
                    queueHealth.pendingWrites > 0
                      ? 'font-semibold text-amber-700 dark:text-amber-400'
                      : undefined
                  }
                >
                  {queueHealth.pendingWrites} change{queueHealth.pendingWrites === 1 ? '' : 's'}
                </dd>
                <dt>Sync status</dt>
                <dd
                  className={
                    queueHealth.state === 'blocked' || queueHealth.state === 'error'
                      ? 'font-semibold text-destructive'
                      : 'font-semibold'
                  }
                >
                  {formatQueueState(queueHealth.state)}
                </dd>
              </dl>
              <details className="min-w-0 text-sm text-muted-foreground">
                <summary className="cursor-pointer">Show device ID</summary>
                <code className="block rounded-md bg-muted p-3 text-xs leading-relaxed break-all">
                  {connection.deviceId}
                </code>
              </details>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Button
                type="button"
                onClick={() => void handleSyncNow()}
                disabled={syncState.phase === 'syncing' || disconnecting}
              >
                {syncState.phase === 'syncing' ? (
                  <RefreshCw className="animate-spin" />
                ) : (
                  <RefreshCw />
                )}
                {syncState.phase === 'syncing' ? 'Syncing…' : 'Sync now'}
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={disconnecting || syncState.phase === 'syncing'}
                  >
                    <Unplug />
                    {disconnecting ? 'Disconnecting…' : 'Disconnect'}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent className="max-w-[calc(100%-2rem)] [overflow-wrap:anywhere]">
                  <AlertDialogHeader>
                    <AlertDialogTitle>Disconnect from {connection.datasetName}?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This device will stop syncing. You’ll need an invite to join again.
                      {queueHealth.pendingWrites > 0 &&
                        ' You have unsent changes. Cancel and tap Sync now to share them first.'}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel className="h-auto min-h-11 py-3">Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      className="h-auto min-h-11 py-3"
                      onClick={() => void handleDisconnect()}
                    >
                      Disconnect this device
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>

          <Separator />

          {pendingCollisions[0] && (
            <Alert variant="destructive">
              <AlertTitle>Is this your scout profile?</AlertTitle>
              <AlertDescription className="space-y-3">
                <p>
                  Your name on this device, <strong>{pendingCollisions[0].localName}</strong>,
                  matches <strong>{pendingCollisions[0].remoteName}</strong> in the team space. If
                  that’s you, use that profile. Otherwise, enter a different name to keep your
                  reports separate.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={() => void handleCollisionResolution('join-existing')}
                  >
                    That’s my profile
                  </Button>
                </div>
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <Input
                    aria-label="New scout name"
                    placeholder="Enter a different name"
                    maxLength={MAX_SCOUT_NAME_LENGTH}
                    value={replacementName}
                    onChange={event => setReplacementName(event.target.value)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!replacementName.trim()}
                    onClick={() => void handleCollisionResolution('use-another-name')}
                  >
                    Use another name
                  </Button>
                </div>
                {collisionError && <p>{collisionError}</p>}
              </AlertDescription>
            </Alert>
          )}

          {skippedProfiles.length > 0 && (
            <Alert>
              <AlertTitle>
                {skippedProfiles.length === 1
                  ? 'A scout profile couldn’t be synced'
                  : `${skippedProfiles.length} scout profiles couldn’t be synced`}
              </AlertTitle>
              <AlertDescription className="wrap-anywhere">
                <p>
                  The team’s copy is broken for <strong>{skippedProfiles.join(', ')}</strong>.
                  Scouting reports still sync. Ask your scouting lead to delete the broken profile
                  in Manage Sync.
                </p>
              </AlertDescription>
            </Alert>
          )}

          <Field label="Events to sync" htmlFor="joined-remote-sync-scope">
            <SyncEventSelector
              id="joined-remote-sync-scope"
              value={scopeText}
              disabled={isSavingScope}
              onChange={value => {
                setScopeText(value);
                setScopeChange(null);
              }}
              action={
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSavingScope}
                  className="md:col-start-2 md:row-start-1"
                  onClick={() => void handleScopeUpdate()}
                >
                  Save events
                </Button>
              }
            />
          </Field>
          <p className="text-xs text-muted-foreground">
            Removing an event clears its records from this device. Your team keeps its copy.
          </p>

          {scopeChange?.status === 'confirmation-required' && (
            <div role="alert">
              <DestructiveAction
                title="Changing events will remove work from this device"
                description={
                  <>
                    {scopeChange.reviewChanged && (
                      <p>Your work changed. Check the new counts before you continue.</p>
                    )}
                    <p>
                      Changing events will discard {scopeChange.unsyncedWriteCount} unsent change
                      {scopeChange.unsyncedWriteCount === 1 ? '' : 's'} and remove{' '}
                      {scopeChange.prunableRecordCount} scouting record
                      {scopeChange.prunableRecordCount === 1 ? '' : 's'} from this device. Your
                      team’s shared records will stay the same.
                    </p>
                  </>
                }
              >
                <div className="grid gap-2">
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={isSavingScope}
                    onClick={() => void handleScopeUpdate(true)}
                  >
                    Remove work and save events
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setScopeChange(null)}>
                    Keep current events
                  </Button>
                </div>
              </DestructiveAction>
            </div>
          )}

          {scopeChange?.status === 'applied' && (
            <Alert>
              <AlertTitle>Events saved</AlertTitle>
              <AlertDescription>
                Removed {scopeChange.prunedRecordCount} record
                {scopeChange.prunedRecordCount === 1 ? '' : 's'} from this device. Your team’s
                shared records stayed the same.
              </AlertDescription>
            </Alert>
          )}

          {scopeError && (
            <Alert variant="destructive">
              <AlertTitle>Couldn’t save events</AlertTitle>
              <AlertDescription>{scopeError}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      {disconnectError && (
        <Alert variant="destructive">
          <AlertTitle>Couldn’t disconnect</AlertTitle>
          <AlertDescription>{disconnectError}</AlertDescription>
        </Alert>
      )}

      {syncState.phase === 'error' && syncState.brokenRecords && (
        <Alert variant="destructive">
          <AlertTitle>
            {syncState.brokenRecords.length === 1
              ? 'A broken report is stopping sync'
              : `${syncState.brokenRecords.length} broken reports are stopping sync`}
          </AlertTitle>
          <AlertDescription className="wrap-anywhere">
            <ul className="font-semibold">
              {syncState.brokenRecords.slice(0, 5).map((record, index) => (
                <li key={index}>{record}</li>
              ))}
              {syncState.brokenRecords.length > 5 && (
                <li>and {syncState.brokenRecords.length - 5} more</li>
              )}
            </ul>
            <p>
              Your unsent reports are safe on this device. Ask your scouting lead to delete{' '}
              {syncState.brokenRecords.length === 1 ? 'this report' : 'these reports'} in Manage
              Sync, then tap Sync now.
            </p>
            <details>
              <summary className="cursor-pointer">Show error details</summary>
              {syncState.error}
            </details>
          </AlertDescription>
        </Alert>
      )}

      {syncState.phase === 'error' && syncState.error && !syncState.brokenRecords && (
        <Alert variant="destructive">
          <AlertTitle>Couldn’t sync</AlertTitle>
          <AlertDescription>
            Check your connection and tap Sync now again. If it still fails, show these details to
            your scouting lead.
            <details>
              <summary className="cursor-pointer">Show error details</summary>
              {syncState.error}
            </details>
          </AlertDescription>
        </Alert>
      )}

      {syncState.phase === 'idle' && syncState.lastResult && (
        <Alert>
          <AlertTitle>Sync complete</AlertTitle>
          <AlertDescription>
            Sent {syncState.lastResult.pushedCount} change
            {syncState.lastResult.pushedCount === 1 ? '' : 's'} and received{' '}
            {syncState.lastResult.pulledCount} team update
            {syncState.lastResult.pulledCount === 1 ? '' : 's'}.
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

function formatQueueState(state: string): string {
  switch (state) {
    case 'idle':
      return 'No changes waiting';
    case 'healthy':
      return 'Ready to sync';
    case 'offline':
      return 'Offline — sync when you’re back online';
    case 'blocked':
      return 'Can’t send changes';
    case 'error':
      return 'Needs attention';
    default:
      return 'Waiting to sync';
  }
}

function parseEventKeys(value: string): string[] | undefined {
  const eventKeys = value
    .split(/[\s,]+/)
    .map(eventKey => eventKey.trim())
    .filter(Boolean);
  return eventKeys.length > 0 ? eventKeys : undefined;
}

function formatEventSyncScopeInput(connection: RemoteSyncConnection): string {
  return connection.eventSyncScope.mode === 'all'
    ? ''
    : connection.eventSyncScope.eventKeys.join(', ');
}
