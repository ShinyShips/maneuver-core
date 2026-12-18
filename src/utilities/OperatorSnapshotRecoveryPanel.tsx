import { Download, HardDrive, RefreshCw, RotateCcw, Upload } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { Badge } from '@/core/components/ui/badge';
import { Button } from '@/core/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/core/components/ui/card';
import { Input } from '@/core/components/ui/input';
import { Label } from '@/core/components/ui/label';
import { Separator } from '@/core/components/ui/separator';
import type {
  OperatorDatasetWorkspaceActions,
  OperatorDatasetWorkspaceState,
} from './operatorWorkspaceTypes';

export function OperatorSnapshotRecoveryPanel({
  state,
  actions,
}: {
  state: OperatorDatasetWorkspaceState;
  actions: OperatorDatasetWorkspaceActions;
}) {
  const busy = Boolean(state.busyAction);
  const datasetName =
    state.activeDataset?.displayName ?? state.importedSnapshot?.datasetName ?? 'selected dataset';
  const typedConfirmationMatches = state.restoreConfirmation === datasetName;
  const snapshotMatchesActiveDataset = Boolean(
    state.importedSnapshot &&
    (!state.activeDataset || state.importedSnapshot.datasetId === state.activeDataset.datasetId)
  );
  const restoreAuthorized =
    typedConfirmationMatches && snapshotMatchesActiveDataset && Boolean(state.restoreReason.trim());
  const emergencyRetryAuthorized =
    !state.emergencyRestoreRequired || state.emergencyRestoreAcknowledged;

  return (
    <Card className="rounded-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-xl">
          <HardDrive className="size-5" />
          Server-local snapshots and restore
        </CardTitle>
        <CardDescription>
          These operations use the team-run local recovery agent, never a Maneuver-operated hosted
          service.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <section className="space-y-3" aria-labelledby="recovery-agent-title">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 id="recovery-agent-title" className="font-semibold">
                Local recovery agent
              </h3>
              <p className="text-sm text-muted-foreground">
                {state.recoveryAgent.endpoint ?? 'No loopback endpoint reported'}
              </p>
            </div>
            <Badge variant={state.recoveryAgent.state === 'connected' ? 'default' : 'outline'}>
              {formatAgentState(state.recoveryAgent.state)}
            </Badge>
          </div>
          {state.recoveryAgent.message && (
            <p className="text-sm text-muted-foreground">{state.recoveryAgent.message}</p>
          )}
          <div className="grid gap-3 md:grid-cols-3">
            <div className="grid gap-2">
              <Label htmlFor="operator-recovery-agent-endpoint">
                Local recovery agent endpoint
              </Label>
              <Input
                id="operator-recovery-agent-endpoint"
                type="url"
                value={state.recoveryAgentEndpoint}
                disabled={busy}
                onChange={event => actions.onRecoveryAgentEndpointChange(event.target.value)}
                placeholder="http://127.0.0.1:43114"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="operator-recovery-agent-token">
                Local recovery agent bearer token
              </Label>
              <Input
                id="operator-recovery-agent-token"
                type="password"
                autoComplete="off"
                value={state.recoveryAgentToken}
                disabled={busy}
                onChange={event => actions.onRecoveryAgentTokenChange(event.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="operator-recovery-agent-nonce">Local recovery agent nonce</Label>
              <Input
                id="operator-recovery-agent-nonce"
                type="password"
                autoComplete="off"
                value={state.recoveryAgentNonce}
                disabled={busy}
                onChange={event => actions.onRecoveryAgentNonceChange(event.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={
                busy ||
                !state.recoveryAgentEndpoint.trim() ||
                !state.recoveryAgentToken.trim() ||
                !state.recoveryAgentNonce.trim()
              }
              onClick={actions.onConnectRecoveryAgent}
            >
              Connect to local recovery agent
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy || state.recoveryAgent.state === 'checking'}
              onClick={actions.onRefreshRecoveryAgentStatus}
            >
              <RefreshCw />
              Check local recovery agent
            </Button>
          </div>
        </section>

        <Separator />

        <section className="space-y-4" aria-labelledby="snapshot-list-title">
          <div>
            <h3 id="snapshot-list-title" className="font-semibold">
              Recovery snapshots
            </h3>
            <p className="text-sm text-muted-foreground">
              Capture a portable copy before cleanup, reset, or migration. The Recovery agent lists
              snapshots persisted for this dataset across Utilities and agent restarts.
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="operator-snapshot-label">Snapshot label</Label>
            <Input
              id="operator-snapshot-label"
              value={state.snapshotLabel}
              disabled={busy || !state.activeDataset}
              onChange={event => actions.onSnapshotLabelChange(event.target.value)}
              placeholder="Before qualification 12 cleanup"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={
                busy ||
                !state.activeDataset ||
                state.recoveryAgent.state !== 'connected' ||
                !state.snapshotLabel.trim()
              }
              onClick={actions.onCreateSnapshot}
              aria-label={`Create recovery snapshot labeled ${state.snapshotLabel.trim() || 'unnamed'}`}
            >
              <HardDrive />
              Create recovery snapshot
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy || !state.activeDataset || state.recoveryAgent.state !== 'connected'}
              onClick={actions.onRefreshSnapshots}
            >
              <RefreshCw />
              Refresh recovery snapshots
            </Button>
          </div>
          {state.snapshots.length === 0 ? (
            <p className="text-sm text-muted-foreground">No snapshots are available.</p>
          ) : (
            <ul className="space-y-2">
              {state.snapshots.map(snapshot => (
                <li
                  key={snapshot.snapshotId}
                  className="flex flex-col gap-3 rounded-md border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="font-medium">{snapshot.label}</p>
                    <p className="text-xs text-muted-foreground">
                      {snapshot.documentCount} documents / {formatTimestamp(snapshot.createdAt)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || state.recoveryAgent.state !== 'connected'}
                    onClick={() => actions.onDownloadSnapshot(snapshot.snapshotId)}
                    aria-label={`Download recovery snapshot ${snapshot.label}`}
                  >
                    <Download />
                    Download snapshot
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <Separator />

        <section className="space-y-4" aria-labelledby="snapshot-restore-title">
          <div>
            <h3 id="snapshot-restore-title" className="flex items-center gap-2 font-semibold">
              <Upload className="size-4" />
              Import and restore snapshot
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Import first to inspect its identity and document count before authorizing restore. If
              no dataset is open, the Recovery agent may bootstrap this snapshot into an absent
              target only when it was started with the target operator UID.
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="operator-snapshot-file">Portable recovery snapshot file</Label>
            <Input
              id="operator-snapshot-file"
              type="file"
              accept="application/json,.json"
              disabled={busy || state.recoveryAgent.state !== 'connected'}
              onChange={event => {
                const file = event.target.files?.[0];
                if (file) actions.onImportSnapshot(file);
              }}
            />
          </div>

          {state.importedSnapshot && (
            <>
              <div className="grid gap-2 rounded-md border border-border p-4 text-sm sm:grid-cols-2">
                <Summary label="File" value={state.importedSnapshot.fileName} />
                <Summary label="Snapshot" value={state.importedSnapshot.snapshotId} />
                <Summary label="Dataset" value={state.importedSnapshot.datasetName} />
                <Summary
                  label="Documents"
                  value={state.importedSnapshot.documentCount.toString()}
                />
              </div>
              <Alert variant="destructive">
                <AlertTitle>Restore replaces canonical dataset state</AlertTitle>
                <AlertDescription>
                  {state.activeDataset
                    ? 'This snapshot must match the active dataset. The Recovery agent first attempts an automatic pre-restore safety snapshot, then replaces canonical state. Confirm the active dataset name on every attempt.'
                    : 'This creates the absent Team dataset from the imported snapshot. The Recovery agent must have been started with the target operator UID. There is no prior dataset to safety-snapshot. Confirm the snapshot dataset name.'}
                </AlertDescription>
              </Alert>
              <div className="grid gap-2">
                <Label htmlFor="operator-restore-confirmation">
                  Type dataset name to authorize restore
                </Label>
                <Input
                  id="operator-restore-confirmation"
                  autoComplete="off"
                  value={state.restoreConfirmation}
                  disabled={busy}
                  onChange={event => actions.onRestoreConfirmationChange(event.target.value)}
                  placeholder={datasetName}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="operator-restore-reason">Restore reason</Label>
                <Input
                  id="operator-restore-reason"
                  value={state.restoreReason}
                  disabled={busy}
                  onChange={event => actions.onRestoreReasonChange(event.target.value)}
                  placeholder="Rollback corrupted scouting imports"
                />
              </div>
              {state.emergencyRestoreRequired && (
                <>
                  <Alert variant="destructive">
                    <AlertTitle>Automatic safety snapshot failed</AlertTitle>
                    <AlertDescription>
                      {state.emergencyRestoreFailureMessage ??
                        'The Recovery agent requires an explicitly acknowledged emergency retry.'}
                    </AlertDescription>
                  </Alert>
                  <label className="flex items-start gap-3 rounded-md border border-destructive/40 p-3 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1 size-4"
                      checked={state.emergencyRestoreAcknowledged}
                      disabled={busy}
                      onChange={event =>
                        actions.onEmergencyRestoreAcknowledgedChange(event.target.checked)
                      }
                    />
                    <span>
                      I understand the Recovery agent could not create its automatic safety
                      snapshot. Retry using the emergency override retained inside the local agent.
                    </span>
                  </label>
                </>
              )}
              <Button
                type="button"
                variant="destructive"
                disabled={
                  busy ||
                  !state.importedSnapshot ||
                  state.recoveryAgent.state !== 'connected' ||
                  !restoreAuthorized ||
                  !emergencyRetryAuthorized
                }
                onClick={actions.onRestoreImportedSnapshot}
                aria-label={`Restore imported snapshot into ${datasetName}${
                  state.emergencyRestoreRequired && state.emergencyRestoreAcknowledged
                    ? ' with emergency override'
                    : ''
                }`}
              >
                <RotateCcw />
                Restore imported snapshot
              </Button>
            </>
          )}
        </section>
      </CardContent>
    </Card>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="truncate font-medium">{value}</p>
    </div>
  );
}

function formatAgentState(state: 'checking' | 'connected' | 'disconnected'): string {
  if (state === 'connected') return 'Connected';
  if (state === 'checking') return 'Checking';
  return 'Disconnected';
}

function formatTimestamp(timestamp: number): string {
  return new Date(timestamp).toLocaleString();
}
