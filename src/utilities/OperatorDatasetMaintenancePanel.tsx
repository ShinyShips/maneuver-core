import { DestructiveAction } from '@/core/components/remote-sync/DestructiveAction';
import { RotateCcw, ShieldAlert } from 'lucide-react';
import { Button } from '@/core/components/ui/button';
import { CardContent } from '@/core/components/ui/card';
import { OperatorCard } from './OperatorCard';
import { Input } from '@/core/components/ui/input';
import { Label } from '@/core/components/ui/label';
import { MaintenanceControls } from '@/core/components/remote-sync/MaintenanceControls';
import type {
  OperatorDatasetWorkspaceActions,
  OperatorDatasetWorkspaceState,
} from './operatorWorkspaceTypes';

export function OperatorDatasetMaintenancePanel({
  state,
  actions,
  onOpenPermissions,
  onOpenBackup,
}: {
  state: OperatorDatasetWorkspaceState;
  actions: OperatorDatasetWorkspaceActions;
  onOpenPermissions(): void;
  onOpenBackup(): void;
}) {
  const datasetName = state.activeDataset?.displayName ?? 'selected dataset';
  const busy = Boolean(state.busyAction);
  const cleanupAuthorityReady = Boolean(
    state.activeDataset &&
    state.cleanupAuthority.state === 'ready' &&
    state.cleanupAuthority.datasetId === state.activeDataset.datasetId
  );
  const canReset = Boolean(actions.onSetDeviceAccess) || state.recoveryAgent.state === 'connected';
  const globalResetReady =
    Boolean(state.activeDataset) && canReset && state.globalResetConfirmation === datasetName;

  return (
    <OperatorCard
      icon={ShieldAlert}
      title="Delete records or disconnect devices"
      description={`These actions affect the team space “${datasetName}”.`}
    >
      <CardContent className="flex flex-col gap-6">
        {!cleanupAuthorityReady ? (
          actions.onSetDeviceAccess ? (
            <p role="alert">
              Check that the latest Maneuver rules are published in Firestore, then reopen this team
              space.
            </p>
          ) : (
            <section className="space-y-3 rounded-lg border p-4">
              <h3 className="font-semibold">Device permission required</h3>
              <p className="text-sm text-muted-foreground">
                To delete shared records or disconnect one device, this browser must join the team
                space through My Device and have a permission code for this device.
              </p>
              <Button type="button" variant="outline" onClick={onOpenPermissions}>
                Open device permissions
              </Button>
            </section>
          )
        ) : (
          <MaintenanceControls
            key={state.activeDataset?.datasetId}
            datasetId={state.activeDataset?.datasetId}
            state={state}
            actions={actions}
            datasetName={datasetName}
            busy={busy}
          />
        )}

        <DestructiveAction
          title="Disconnect everyone?"
          description="All devices will stop syncing and old invites will stop working. Device permissions will be removed. Team records stay in place. Every scout must rejoin with the new invite. Keep local data for review."
        >
          <p>
            {canReset
              ? `Enter the team space name exactly as shown here — ${datasetName}`
              : 'Connect the backup tool on this computer to enable this action.'}
          </p>
          {!canReset && (
            <Button type="button" variant="outline" onClick={onOpenBackup}>
              Open backup tool settings
            </Button>
          )}
          <div className="grid gap-2">
            <Label htmlFor="operator-global-reset-confirmation">
              Type the team space name to disconnect everyone
            </Label>
            <Input
              id="operator-global-reset-confirmation"
              autoComplete="off"
              value={state.globalResetConfirmation}
              disabled={busy || !state.activeDataset || !canReset}
              onChange={event => actions.onGlobalResetConfirmationChange(event.target.value)}
            />
          </div>
          <Button
            type="button"
            variant="destructive"
            className="w-full"
            disabled={busy || !globalResetReady}
            onClick={actions.onGlobalResetAndRotate}
            aria-label={`Disconnect all devices from ${datasetName} and require every device to rejoin`}
          >
            <RotateCcw />
            Disconnect everyone and get a new invite
          </Button>
        </DestructiveAction>
      </CardContent>
    </OperatorCard>
  );
}
