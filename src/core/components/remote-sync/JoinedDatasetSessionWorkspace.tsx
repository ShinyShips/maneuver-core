import { useEffect, useState, type ReactNode } from 'react';
import { CheckCircle2, RefreshCw, Unplug } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { Button } from '@/core/components/ui/button';
import { Card, CardContent } from '@/core/components/ui/card';
import { Input } from '@/core/components/ui/input';
import { Label } from '@/core/components/ui/label';
import { Separator } from '@/core/components/ui/separator';
import { useRemoteSyncRuntime } from '@/core/contexts/RemoteSyncRuntimeContext';
import { useRemoteSyncQueueHealth } from '@/core/hooks/useRemoteSyncQueueHealth';
import { updateEventSyncScope, type EventSyncScopeChangeResult } from '@/core/sync/eventSyncScope';
import { disconnectJoinedRemoteSyncDevice } from '@/core/sync/remoteSyncCleanupWorkflow';
import type { RemoteSyncConnection } from '@/core/sync/remoteSyncConnection';
import {
  loadPendingScoutNameCollisions,
  resolveScoutNameCollision,
} from '@/core/sync/scoutNameCollision';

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
  const [replacementName, setReplacementName] = useState('');
  const [collisionError, setCollisionError] = useState<string | null>(null);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);

  useEffect(() => {
    const refreshCollisions = () => {
      setPendingCollisions(loadPendingScoutNameCollisions(connection.datasetId));
    };

    refreshCollisions();
    window.addEventListener('remoteSyncQueueChanged', refreshCollisions);
    return () => window.removeEventListener('remoteSyncQueueChanged', refreshCollisions);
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
      setScopeError(
        error instanceof Error ? error.message : 'Event sync scope could not be saved.'
      );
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
        error instanceof Error ? error.message : 'Scout-name collision could not be resolved.'
      );
    }
  };

  const handleDisconnect = async () => {
    setDisconnectError(null);
    try {
      await disconnectJoinedRemoteSyncDevice(connection);
    } catch (error) {
      setDisconnectError(
        error instanceof Error
          ? `Cleanup authority could not be removed: ${error.message}`
          : 'Cleanup authority could not be removed before disconnecting.'
      );
    }
  };

  return (
    <>
      <Card className="rounded-md border-emerald-500/40">
        <CardContent className="flex flex-col gap-5 pt-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="size-5 text-emerald-500" />
                <h2 className="text-lg font-semibold">Joined to {connection.datasetName}</h2>
              </div>
              <p className="text-sm text-muted-foreground">
                Device {connection.deviceDisplayName} / {formatEventSyncScope(connection)} /{' '}
                {queueHealth.pendingWrites} queued change
                {queueHealth.pendingWrites === 1 ? '' : 's'} / {formatQueueState(queueHealth.state)}
              </p>
              <p className="font-mono text-xs text-muted-foreground">
                Device ID: {connection.deviceId}
              </p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                onClick={() => void handleSyncNow()}
                disabled={syncState.phase === 'syncing'}
              >
                {syncState.phase === 'syncing' ? (
                  <RefreshCw className="animate-spin" />
                ) : (
                  <RefreshCw />
                )}
                Sync now
              </Button>
              <Button type="button" variant="outline" onClick={() => void handleDisconnect()}>
                <Unplug />
                Disconnect
              </Button>
            </div>
          </div>

          <Separator />

          {pendingCollisions[0] && (
            <Alert variant="destructive">
              <AlertTitle>Scout-name collision</AlertTitle>
              <AlertDescription className="space-y-3">
                <p>
                  Local Scout profile <strong>{pendingCollisions[0].localName}</strong> matches the
                  existing Team dataset profile <strong>{pendingCollisions[0].remoteName}</strong>.
                  Choose explicitly before profile sync continues.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={() => void handleCollisionResolution('join-existing')}
                  >
                    Join existing profile
                  </Button>
                </div>
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <Input
                    aria-label="Replacement Scout name"
                    placeholder="Use another Scout name"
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

          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
            <Field label="Event sync scope" htmlFor="joined-remote-sync-scope">
              <Input
                id="joined-remote-sync-scope"
                placeholder="All events, or comma-separated event keys"
                value={scopeText}
                onChange={event => {
                  setScopeText(event.target.value);
                  setScopeChange(null);
                }}
              />
            </Field>
            <Button
              type="button"
              variant="outline"
              disabled={isSavingScope}
              onClick={() => void handleScopeUpdate()}
            >
              Save local scope
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Blank means all events. Narrowing this device&apos;s scope prunes out-of-scope scouting
            records locally; it never deletes records from the shared Team dataset.
          </p>

          {scopeChange?.status === 'confirmation-required' && (
            <Alert variant="destructive">
              <AlertTitle>Destructive scope change</AlertTitle>
              <AlertDescription className="space-y-3">
                {scopeChange.reviewChanged && (
                  <p>Local data changed since your last review. Check the impact again.</p>
                )}
                <p>
                  This local-only change would discard {scopeChange.unsyncedWriteCount} unsynced
                  local write{scopeChange.unsyncedWriteCount === 1 ? '' : 's'} and prune{' '}
                  {scopeChange.prunableRecordCount} local scouting record
                  {scopeChange.prunableRecordCount === 1 ? '' : 's'}. Team dataset records are not
                  deleted.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={isSavingScope}
                    onClick={() => void handleScopeUpdate(true)}
                  >
                    Confirm local pruning
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setScopeChange(null)}>
                    Keep current scope
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          )}

          {scopeChange?.status === 'applied' && (
            <Alert>
              <AlertTitle>Local scope updated</AlertTitle>
              <AlertDescription>
                Pruned {scopeChange.prunedRecordCount} local record
                {scopeChange.prunedRecordCount === 1 ? '' : 's'}. Team dataset contents were not
                changed.
              </AlertDescription>
            </Alert>
          )}

          {scopeError && (
            <Alert variant="destructive">
              <AlertTitle>Scope update blocked</AlertTitle>
              <AlertDescription>{scopeError}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      {disconnectError && (
        <Alert variant="destructive">
          <AlertTitle>Disconnect blocked</AlertTitle>
          <AlertDescription>{disconnectError}</AlertDescription>
        </Alert>
      )}

      {syncState.phase === 'error' && syncState.error && (
        <Alert variant="destructive">
          <AlertTitle>Sync blocked</AlertTitle>
          <AlertDescription>{syncState.error}</AlertDescription>
        </Alert>
      )}

      {syncState.phase === 'idle' && syncState.lastResult && (
        <Alert>
          <AlertTitle>Sync complete</AlertTitle>
          <AlertDescription>
            Pushed {syncState.lastResult.pushedCount} queued change
            {syncState.lastResult.pushedCount === 1 ? '' : 's'} and applied{' '}
            {syncState.lastResult.pulledCount} remote change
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
      return 'Queue idle';
    case 'healthy':
      return 'Queue healthy';
    case 'offline':
      return 'Ready when connected';
    case 'blocked':
      return 'Queue blocked';
    case 'error':
      return 'Needs attention';
    default:
      return 'Queue pending';
  }
}

function parseEventKeys(value: string): string[] | undefined {
  const eventKeys = value
    .split(/[\s,]+/)
    .map(eventKey => eventKey.trim())
    .filter(Boolean);
  return eventKeys.length > 0 ? eventKeys : undefined;
}

function formatEventSyncScope(connection: RemoteSyncConnection): string {
  return formatEventSyncScopeValue(connection, 'All events');
}

function formatEventSyncScopeInput(connection: RemoteSyncConnection): string {
  return formatEventSyncScopeValue(connection, '');
}

function formatEventSyncScopeValue(
  connection: RemoteSyncConnection,
  allEventsValue: string
): string {
  return connection.eventSyncScope.mode === 'all'
    ? allEventsValue
    : connection.eventSyncScope.eventKeys.join(', ');
}
