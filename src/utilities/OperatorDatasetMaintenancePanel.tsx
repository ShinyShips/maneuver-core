import { RotateCcw, ShieldAlert, Trash2, UserX } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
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
import { Textarea } from '@/core/components/ui/textarea';
import type {
  OperatorDatasetWorkspaceActions,
  OperatorDatasetWorkspaceState,
} from './operatorWorkspaceTypes';

export function OperatorDatasetMaintenancePanel({
  state,
  actions,
}: {
  state: OperatorDatasetWorkspaceState;
  actions: OperatorDatasetWorkspaceActions;
}) {
  const datasetName = state.activeDataset?.displayName ?? 'selected dataset';
  const busy = Boolean(state.busyAction);
  const cleanupAuthorityReady = Boolean(
    state.activeDataset &&
      state.cleanupAuthority.state === 'ready' &&
      state.cleanupAuthority.datasetId === state.activeDataset.datasetId
  );
  const cleanupReady = Boolean(
    cleanupAuthorityReady &&
    state.cleanupTargetsText.trim() &&
    state.cleanupReason.trim() &&
    state.cleanupAcknowledged
  );
  const revocationReady = Boolean(
    cleanupAuthorityReady && state.revocationTargetDeviceId && state.revocationAcknowledged
  );
  const globalResetReady =
    Boolean(state.activeDataset) &&
    state.recoveryAgent.state === 'connected' &&
    state.globalResetConfirmation === datasetName;

  return (
    <Card className="rounded-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-xl">
          <ShieldAlert className="size-5" />
          Dataset maintenance
        </CardTitle>
        <CardDescription>
          Joined-device Cleanup authority performs targeted maintenance. Dataset-wide reset uses only
          the connected server-local Recovery agent.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <section className="space-y-4" aria-labelledby="canonical-cleanup-title">
          <div>
            <h3 id="canonical-cleanup-title" className="flex items-center gap-2 font-semibold">
              <Trash2 className="size-4" />
              Canonical document cleanup
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Enter up to five documents per action, one per line as document-type|document-id.
            </p>
          </div>
          <Alert variant="destructive">
            <AlertTitle>Writes replicated tombstones</AlertTitle>
            <AlertDescription>
              Cleanup removes these documents from normal shared state on every joined device.
            </AlertDescription>
          </Alert>
          <div className="grid gap-2">
            <Label htmlFor="operator-cleanup-targets">Canonical document targets</Label>
            <Textarea
              id="operator-cleanup-targets"
              className="min-h-28 font-mono text-xs"
              value={state.cleanupTargetsText}
              disabled={busy || !cleanupAuthorityReady}
              onChange={event => actions.onCleanupTargetsTextChange(event.target.value)}
              placeholder="match-scouting-entry|2026miket::qm1::3314::red"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="operator-cleanup-reason">Cleanup reason</Label>
            <Input
              id="operator-cleanup-reason"
              value={state.cleanupReason}
              disabled={busy || !cleanupAuthorityReady}
              onChange={event => actions.onCleanupReasonChange(event.target.value)}
              placeholder="Why should these shared documents be removed?"
            />
          </div>
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1 size-4"
              checked={state.cleanupAcknowledged}
              disabled={busy || !cleanupAuthorityReady}
              onChange={event => actions.onCleanupAcknowledgedChange(event.target.checked)}
            />
            <span>I understand this cleanup is replicated to every joined device.</span>
          </label>
          <Button
            type="button"
            variant="destructive"
            disabled={busy || !cleanupReady}
            onClick={actions.onCleanupCanonicalDocuments}
            aria-label={`Delete canonical documents from ${datasetName}`}
          >
            <Trash2 />
            Delete canonical documents
          </Button>
        </section>

        <Separator />

        <section className="space-y-4" aria-labelledby="device-revocation-title">
          <div>
            <h3 id="device-revocation-title" className="flex items-center gap-2 font-semibold">
              <UserX className="size-4" />
              Revoke one joined device
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              The selected device is disconnected and must complete the normal join flow again.
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="operator-revocation-target">Joined device to revoke</Label>
            <select
              id="operator-revocation-target"
              className="border-input bg-background h-9 rounded-md border px-3 text-sm"
              value={state.revocationTargetDeviceId}
              disabled={busy || !cleanupAuthorityReady}
              onChange={event => actions.onRevocationTargetDeviceIdChange(event.target.value)}
            >
              <option value="">Select a joined device</option>
              {state.joinedDevices.map(device => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.displayName} ({device.deviceId})
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1 size-4"
              checked={state.revocationAcknowledged}
              disabled={busy || !state.revocationTargetDeviceId}
              onChange={event => actions.onRevocationAcknowledgedChange(event.target.checked)}
            />
            <span>I understand this device will lose Remote sync access immediately.</span>
          </label>
          <Button
            type="button"
            variant="destructive"
            disabled={busy || !revocationReady}
            onClick={actions.onRevokeDevice}
            aria-label={`Revoke selected device from ${datasetName}`}
          >
            <UserX />
            Revoke selected device
          </Button>
        </section>

        <Separator />

        <section className="space-y-4" aria-labelledby="global-reset-title">
          <div>
            <h3 id="global-reset-title" className="flex items-center gap-2 font-semibold">
              <RotateCcw className="size-4" />
              Global reset and rejoin
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Revokes every joined device and active join credential, then creates one replacement
              join artifact.
            </p>
          </div>
          <Alert variant="destructive">
            <AlertTitle>Every scout must rejoin</AlertTitle>
            <AlertDescription>
              Connect the loopback Recovery agent, then type the exact dataset name to authorize this
              dataset-wide reset: {datasetName}
            </AlertDescription>
          </Alert>
          <div className="grid gap-2">
            <Label htmlFor="operator-global-reset-confirmation">
              Type dataset name to authorize global reset
            </Label>
            <Input
              id="operator-global-reset-confirmation"
              autoComplete="off"
              value={state.globalResetConfirmation}
              disabled={busy || !state.activeDataset || state.recoveryAgent.state !== 'connected'}
              onChange={event => actions.onGlobalResetConfirmationChange(event.target.value)}
            />
          </div>
          <Button
            type="button"
            variant="destructive"
            disabled={busy || !globalResetReady}
            onClick={actions.onGlobalResetAndRotate}
            aria-label={`Globally reset ${datasetName} and require every device to rejoin`}
          >
            <RotateCcw />
            Reset all devices and rotate join credential
          </Button>
        </section>
      </CardContent>
    </Card>
  );
}
