import type { CleanupProgress } from '@/core/sync/parseCanonicalCleanupTargets';
import { CleanupRecordPicker } from './CleanupRecordPicker';
import type { LoadCleanupRecords } from '@/core/sync/types';
import { Trash2, UserX } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { Button } from '@/core/components/ui/button';
import { Input } from '@/core/components/ui/input';
import { Label } from '@/core/components/ui/label';
import { DestructiveAction } from './DestructiveAction';
import { Textarea } from '@/core/components/ui/textarea';
import { ManagementSelect } from './ManagementSelect';

export function MaintenanceControls({
  state,
  actions,
  busy,
  datasetName,
  datasetId,
}: {
  state: {
    cleanupProgress?: CleanupProgress;
    cleanupTargetsText: string;
    cleanupReason: string;
    cleanupAcknowledged: boolean;
    revocationTargetDeviceId: string;
    revocationAcknowledged: boolean;
    joinedDevices: { deviceId: string; displayName: string; isThisDevice?: boolean }[];
  };
  actions: {
    listCleanupRecords?: LoadCleanupRecords;
    onCleanupTargetsTextChange(value: string): void;
    onCleanupReasonChange(value: string): void;
    onCleanupAcknowledgedChange(value: boolean): void;
    onCleanupCanonicalDocuments(): void;
    onRevocationTargetDeviceIdChange(value: string): void;
    onRevocationAcknowledgedChange(value: boolean): void;
    onRevokeDevice(): void;
  };
  busy: boolean;
  datasetName: string;
  datasetId?: string;
}) {
  const cleanupReady = Boolean(
    state.cleanupTargetsText.trim() && state.cleanupReason.trim() && state.cleanupAcknowledged
  );
  const target = state.joinedDevices.find(
    device => device.deviceId === state.revocationTargetDeviceId
  );
  const revocationReady = Boolean(target && state.revocationAcknowledged);
  return (
    <>
      <DestructiveAction
        title="Delete shared records?"
        description="This deletes the selected records for everyone. Each device will remove them the next time it syncs."
      >
        {datasetId && actions.listCleanupRecords ? (
          <CleanupRecordPicker
            datasetId={datasetId}
            load={actions.listCleanupRecords}
            busy={busy}
            value={state.cleanupTargetsText}
            change={actions.onCleanupTargetsTextChange}
          />
        ) : (
          <div className="grid gap-2">
            <Label htmlFor="operator-cleanup-targets">Records to delete</Label>
            <Textarea
              id="operator-cleanup-targets"
              className="min-h-28 font-mono text-xs"
              value={state.cleanupTargetsText}
              disabled={busy}
              onChange={event => actions.onCleanupTargetsTextChange(event.target.value)}
              placeholder="match-scouting-entry|2026miket::qm1::3314::red"
            />
          </div>
        )}
        <div className="grid gap-2">
          <Label htmlFor="operator-cleanup-reason">Reason for deleting</Label>
          <Input
            id="operator-cleanup-reason"
            value={state.cleanupReason}
            disabled={busy}
            onChange={event => actions.onCleanupReasonChange(event.target.value)}
            placeholder="Why are you deleting these records?"
          />
        </div>
        <label className="flex cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            className="size-4 shrink-0"
            checked={state.cleanupAcknowledged}
            disabled={busy}
            onChange={event => actions.onCleanupAcknowledgedChange(event.target.checked)}
          />
          <span>I understand this deletes the records for everyone.</span>
        </label>
        {state.cleanupProgress && (
          <div role="status" className="space-y-1 text-sm">
            <p>
              Deleting records · {state.cleanupProgress.completed} of {state.cleanupProgress.total}{' '}
              complete
            </p>
            <progress
              className="w-full"
              aria-label="Deletion progress"
              value={state.cleanupProgress.completed}
              max={state.cleanupProgress.total}
            />
          </div>
        )}
        <Button
          type="button"
          variant="destructive"
          className="w-full"
          disabled={busy || !cleanupReady}
          onClick={actions.onCleanupCanonicalDocuments}
          aria-label={`Delete shared records from ${datasetName}`}
        >
          <Trash2 />
          Delete shared records
        </Button>
      </DestructiveAction>
      <DestructiveAction
        title="Disconnect one device?"
        description="The selected device will stop syncing right away. It will need an invite to join again."
      >
        <div className="grid gap-2">
          <Label htmlFor="operator-revocation-target">Device to disconnect</Label>
          <ManagementSelect
            id="operator-revocation-target"
            sheetTitle="Device to disconnect"
            value={state.revocationTargetDeviceId}
            placeholder="Select a joined device"
            disabled={busy}
            onValueChange={actions.onRevocationTargetDeviceIdChange}
            options={state.joinedDevices.map(device => ({
              value: device.deviceId,
              label:
                device.displayName +
                (device.isThisDevice ? ' · This device' : '') +
                ' (' +
                device.deviceId +
                ')',
            }))}
          />
        </div>
        {target?.isThisDevice && (
          <Alert variant="destructive">
            <AlertTitle>You’re disconnecting this device</AlertTitle>
            <AlertDescription>
              Sync any unsent reports in My Device first. You’ll need an invite to scout here again.
              Your owner account will still have access to Manage Sync.
            </AlertDescription>
          </Alert>
        )}
        <label className="flex cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            className="size-4 shrink-0"
            checked={state.revocationAcknowledged}
            disabled={busy || !state.revocationTargetDeviceId}
            onChange={event => actions.onRevocationAcknowledgedChange(event.target.checked)}
          />
          <span>I understand this device will lose Remote sync access immediately.</span>
        </label>
        <Button
          type="button"
          variant="destructive"
          className="w-full"
          disabled={busy || !revocationReady}
          onClick={actions.onRevokeDevice}
          aria-label={`Disconnect selected device from ${datasetName}`}
        >
          <UserX />
          Disconnect selected device
        </Button>
      </DestructiveAction>
    </>
  );
}
