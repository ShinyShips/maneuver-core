import { DestructiveAction } from '@/core/components/remote-sync/DestructiveAction';
import { Download, HardDrive, RefreshCw, RotateCcw, Upload } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { Badge } from '@/core/components/ui/badge';
import { Button } from '@/core/components/ui/button';
import { CardContent } from '@/core/components/ui/card';
import { OperatorCard, type OpenOperatorCard } from './OperatorCard';
import { Input } from '@/core/components/ui/input';
import { Label } from '@/core/components/ui/label';
import { Separator } from '@/core/components/ui/separator';
import type {
  OperatorDatasetWorkspaceActions,
  OperatorDatasetWorkspaceState,
} from './operatorWorkspaceTypes';

export function OperatorSnapshotRecoveryPanel({
  openRef,
  state,
  actions,
}: {
  openRef: OpenOperatorCard;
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
    <OperatorCard
      openRef={openRef}
      icon={HardDrive}
      title="Back up or restore team data"
      description="A backup saves a copy of your team’s records. To use these tools, ask whoever runs the team’s server to start the recovery agent on this computer and give you the three details below."
    >
      <CardContent className="flex flex-col gap-6">
        <section className="space-y-3" aria-labelledby="recovery-agent-title">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 id="recovery-agent-title" className="font-semibold">
                Backup tool
              </h3>
              <p className="text-sm text-muted-foreground">
                {state.recoveryAgent.endpoint ?? 'No address yet'}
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
              <Label htmlFor="operator-recovery-agent-endpoint">Server address (endpoint)</Label>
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
              <Label htmlFor="operator-recovery-agent-token">Access key (bearer token)</Label>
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
              <Label htmlFor="operator-recovery-agent-nonce">Connection code (nonce)</Label>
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
              Connect to backup tool
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy || state.recoveryAgent.state === 'checking'}
              onClick={actions.onRefreshRecoveryAgentStatus}
            >
              <RefreshCw />
              Check connection
            </Button>
          </div>
        </section>

        <Separator />

        <section className="space-y-4" aria-labelledby="snapshot-list-title">
          <div>
            <h3 id="snapshot-list-title" className="font-semibold">
              Saved backups
            </h3>
            <p className="text-sm text-muted-foreground">
              Make a backup before deleting records or moving data. Give it a name so you can find
              it later.
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="operator-snapshot-label">Backup name</Label>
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
              aria-label={`Create backup named ${state.snapshotLabel.trim() || 'unnamed'}`}
            >
              <HardDrive />
              Create backup
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy || !state.activeDataset || state.recoveryAgent.state !== 'connected'}
              onClick={actions.onRefreshSnapshots}
            >
              <RefreshCw />
              Refresh backup list
            </Button>
          </div>
          {state.snapshots.length === 0 ? (
            <p className="text-sm text-muted-foreground">No backups found.</p>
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
                    aria-label={`Download backup ${snapshot.label}`}
                  >
                    <Download />
                    Download backup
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
              Restore from a backup
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Choose a backup file to check the team name and record count. Choosing a file won’t
              change any data.
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="operator-snapshot-file">Backup file</Label>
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
                <Summary label="Backup ID" value={state.importedSnapshot.snapshotId} />
                <Summary label="Team space" value={state.importedSnapshot.datasetName} />
                <Summary label="Records" value={state.importedSnapshot.documentCount.toString()} />
              </div>
              <DestructiveAction
                title="Restore backup?"
                description={
                  state.activeDataset
                    ? 'Restoring replaces the records in this team space with the backup. You may lose newer work. The backup tool will try to save a copy of the current records first. Check the name each time.'
                    : 'This creates a missing team space from the backup. The person running the backup tool must start it with the new owner’s account ID. Check the name in the file.'
                }
              >
                <div className="grid gap-2">
                  <Label htmlFor="operator-restore-confirmation">
                    Type the team space name to restore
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
                      <AlertTitle>We couldn’t back up the current records</AlertTitle>
                      <AlertDescription>
                        {state.emergencyRestoreFailureMessage ??
                          'Only continue if you’re prepared to lose the current records.'}
                      </AlertDescription>
                    </Alert>
                    <label className="flex cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        className="size-4 shrink-0"
                        checked={state.emergencyRestoreAcknowledged}
                        disabled={busy}
                        onChange={event =>
                          actions.onEmergencyRestoreAcknowledgedChange(event.target.checked)
                        }
                      />
                      <span>
                        I understand there’s no new backup. Restore anyway, even if I lose the
                        current records.
                      </span>
                    </label>
                  </>
                )}
                <Button
                  type="button"
                  variant="destructive"
                  className="w-full"
                  disabled={
                    busy ||
                    !state.importedSnapshot ||
                    state.recoveryAgent.state !== 'connected' ||
                    !restoreAuthorized ||
                    !emergencyRetryAuthorized
                  }
                  onClick={actions.onRestoreImportedSnapshot}
                  aria-label={`Restore backup into ${datasetName}${
                    state.emergencyRestoreRequired && state.emergencyRestoreAcknowledged
                      ? ' without a new backup'
                      : ''
                  }`}
                >
                  <RotateCcw />
                  Restore backup
                </Button>
              </DestructiveAction>
            </>
          )}
        </section>
      </CardContent>
    </OperatorCard>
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
