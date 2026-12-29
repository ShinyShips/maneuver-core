import { DestructiveAction } from '@/core/components/remote-sync/DestructiveAction';
import { useEffect, useRef, useState } from 'react';
import {
  Copy,
  Download,
  QrCode,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  TriangleAlert,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { Button } from '@/core/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/core/components/ui/card';
import { OperatorCard, type OpenOperatorCard } from './OperatorCard';
import { Label } from '@/core/components/ui/label';
import { OperatorSelect } from './OperatorSelect';
import { Textarea } from '@/core/components/ui/textarea';
import type {
  OperatorDatasetWorkspaceActions,
  OperatorDatasetWorkspaceState,
  OperatorJoinArtifact,
} from './operatorWorkspaceTypes';

export function OperatorDatasetAccessPanel({
  openRef,
  state,
  actions,
}: {
  openRef: OpenOperatorCard;
  state: OperatorDatasetWorkspaceState;
  actions: OperatorDatasetWorkspaceActions;
}) {
  const busy = Boolean(state.busyAction);

  return (
    <>
      {state.activeDataset && (
        <Card id="scout-invite" className="scroll-mt-4 rounded-md">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-xl">
              <QrCode className="size-5 shrink-0" /> Invite scouts to{' '}
              {state.activeDataset.displayName}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            {state.currentJoinArtifact || state.replacementJoinArtifact ? (
              <p className="text-sm">
                Ask scouts to open Remote Sync → My Device and scan this code. Sign in with your
                account on any device to show this same code again.
              </p>
            ) : (
              <Alert>
                <AlertTitle>Looking for your QR code?</AlertTitle>
                <AlertDescription>
                  This team space has no saved QR code. If you have an older invite file, you can
                  still share it while it’s active. To get a QR code you can open on any device,
                  make a new invite below.
                </AlertDescription>
              </Alert>
            )}
            {state.currentJoinArtifact && (
              <ArtifactCard
                artifact={state.currentJoinArtifact}
                kind="current"
                title="Current invite"
                busy={busy}
                onCopy={() => actions.onCopyJoinArtifact('current')}
                onDownload={() => actions.onDownloadJoinArtifact('current')}
              />
            )}

            {state.replacementJoinArtifact && (
              <>
                <Alert>
                  <AlertTitle>Your new invite is ready</AlertTitle>
                  <AlertDescription>
                    Your new code is saved to this team space. Anyone with it can join, so share it
                    only with your team.
                  </AlertDescription>
                </Alert>
                <ArtifactCard
                  artifact={state.replacementJoinArtifact}
                  kind="replacement"
                  title="New invite"
                  busy={busy}
                  onCopy={() => actions.onCopyJoinArtifact('replacement')}
                  onDownload={() => actions.onDownloadJoinArtifact('replacement')}
                />
              </>
            )}

            <DestructiveAction
              title="Make a new invite?"
              legend="Replace the current invite"
              description="Only make a new invite if you need one. A new invite replaces the old QR code and invite file. Scouts who already joined will stay connected."
            >
              <label className="flex cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  className="size-4 shrink-0"
                  checked={state.rotationAcknowledged}
                  disabled={busy || !state.activeDataset}
                  onChange={event => actions.onRotationAcknowledgedChange(event.target.checked)}
                />
                <span>I understand the old invite will stop working.</span>
              </label>
              <Button
                type="button"
                variant="destructive"
                className="w-full"
                disabled={busy || !state.activeDataset || !state.rotationAcknowledged}
                onClick={actions.onRotateJoinCredential}
                aria-label={`Make a new invite for ${state.activeDataset?.displayName ?? 'selected dataset'}`}
              >
                <RefreshCw />
                Make a new invite
              </Button>
            </DestructiveAction>
          </CardContent>
        </Card>
      )}
      {actions.onSetDeviceAccess ? (
        <OperatorCard
          openRef={openRef}
          icon={ShieldCheck}
          title="Device permissions"
          description="As the owner, you can already manage team data. Give access only to trusted devices."
        >
          <CardContent className="space-y-4">
            {state.cleanupAuthority.state !== 'ready' ? (
              <p role="alert">
                Check that the latest Maneuver rules are published in Firestore, then refresh
                this page.
              </p>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  Devices with access can delete shared records, disconnect devices and review
                  recovered reports. Tap Sync now on the device to see changes.
                </p>
                <DevicePermissions
                  key={state.activeDataset?.datasetId}
                  devices={state.joinedDevices}
                  busy={busy}
                  change={actions.onSetDeviceAccess}
                />
              </>
            )}
          </CardContent>
        </OperatorCard>
      ) : (
        <OperatorCard
          openRef={openRef}
          icon={ShieldCheck}
          title="Device permissions"
          description="Choose the trusted device you’ll use to manage data. You’ll select which device to disconnect separately."
        >
          <CardContent className="space-y-4">
            {state.joinedDevices.length === 0 ? (
              <p className="text-sm">
                No joined devices are listed. Join this space from My Device, then choose
                Refresh status here.
              </p>
            ) : (
              <p className="text-sm">
                Match the ID under My Device → Show device ID. Select that device, make a permission
                code, and paste it below in the same browser that joined.
              </p>
            )}
            <div className="grid gap-2">
              <Label htmlFor="cleanup-provisioning-target">Device to give permission to</Label>
              <OperatorSelect
                id="cleanup-provisioning-target"
                sheetTitle="Device to give permission to"
                value={state.cleanupProvisioningTargetDeviceId}
                placeholder="Select a joined device"
                disabled={busy || !state.activeDataset || state.joinedDevices.length === 0}
                onValueChange={actions.onCleanupProvisioningTargetDeviceIdChange}
                options={state.joinedDevices.map(device => ({
                  value: device.deviceId,
                  label: `${device.displayName} (${device.deviceId})`,
                }))}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={busy || !state.activeDataset || !state.cleanupProvisioningTargetDeviceId}
              onClick={actions.onCreateCleanupProvisioningArtifact}
            >
              <ShieldCheck />
              Make permission code
            </Button>

            {state.cleanupProvisioningArtifact && (
              <div className="grid gap-3 rounded-md border border-border p-4">
                <Alert variant="destructive">
                  <AlertTitle>Keep this code private</AlertTitle>
                  <AlertDescription>
                    Use this code only on the device you chose. It can allow someone to delete team
                    data. You won’t see it again after you leave.
                  </AlertDescription>
                </Alert>
                <Textarea
                  aria-label="Private permission code"
                  className="artifact-json font-mono text-xs"
                  readOnly
                  value={state.cleanupProvisioningArtifact.json}
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={actions.onCopyCleanupProvisioningArtifact}
                  >
                    <Copy /> Copy permission code
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={actions.onDownloadCleanupProvisioningArtifact}
                  >
                    <Download /> Download permission code
                  </Button>
                </div>
              </div>
            )}

            <div className="grid gap-2">
              <Label htmlFor="cleanup-provisioning-artifact-import">
                Permission code for this browser
              </Label>
              <Textarea
                id="cleanup-provisioning-artifact-import"
                className="artifact-json font-mono text-xs"
                spellCheck={false}
                value={state.cleanupProvisioningArtifactJson}
                disabled={busy || !state.activeDataset}
                onChange={event =>
                  actions.onCleanupProvisioningArtifactJsonChange(event.target.value)
                }
                placeholder="Paste the code made for this device"
              />
            </div>
            {state.cleanupAuthority.state === 'ready' ? (
              <Alert>
                <AlertTitle>This device can manage team data</AlertTitle>
                <AlertDescription>
                  {state.cleanupAuthority.deviceDisplayName ?? state.cleanupAuthority.deviceId} can
                  delete records, disconnect devices, and review work
                  {state.cleanupAuthority.expiresAt === undefined
                    ? '.'
                    : ` until ${new Date(state.cleanupAuthority.expiresAt).toLocaleString()}.`}
                </AlertDescription>
              </Alert>
            ) : state.cleanupAuthority.state === 'disconnect-failed' ? (
              <Alert variant="destructive">
                <AlertTitle>Try removing permission again</AlertTitle>
                <AlertDescription>
                  {state.cleanupAuthority.message ??
                    'The server couldn’t remove this permission. Try again before managing team data.'}
                </AlertDescription>
              </Alert>
            ) : (
              <p className="text-sm text-muted-foreground">
                Enter the code to turn on these tools in this browser.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={
                  busy || !state.activeDataset || !state.cleanupProvisioningArtifactJson.trim()
                }
                onClick={actions.onProvisionCleanupAuthority}
              >
                <ShieldCheck /> Allow this browser to manage data
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={
                  busy ||
                  (state.cleanupAuthority.state !== 'ready' &&
                    state.cleanupAuthority.state !== 'disconnect-failed')
                }
                onClick={actions.onDisconnectCleanupAuthority}
              >
                <ShieldOff />
                {state.cleanupAuthority.state === 'disconnect-failed'
                  ? 'Try removing permission again'
                  : 'Remove permission'}
              </Button>
            </div>
          </CardContent>
        </OperatorCard>
      )}
    </>
  );
}

function ArtifactCard({
  artifact,
  kind,
  title,
  busy,
  onCopy,
  onDownload,
}: {
  artifact: OperatorJoinArtifact;
  kind: 'current' | 'replacement';
  title: string;
  busy: boolean;
  onCopy(): void;
  onDownload(): void;
}) {
  return (
    <section className="grid gap-4 rounded-md border border-border p-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <div className="flex flex-col items-center gap-3">
        <div role="img" aria-label={`${title} QR code`} className="bg-white p-2">
          <QRCodeSVG value={artifact.json} size={208} level="M" includeMargin />
        </div>
        <p className="font-mono text-xs text-muted-foreground">{artifact.credentialId}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onCopy}>
            <Copy />
            Copy {kind} invite
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={onDownload}>
            <Download />
            Download {kind} invite
          </Button>
        </div>
        <Label htmlFor={`${kind}-join-artifact`}>{title} text</Label>
        <Textarea
          id={`${kind}-join-artifact`}
          className="artifact-json font-mono text-xs"
          readOnly
          value={artifact.json}
        />
      </div>
    </section>
  );
}

type Device = OperatorDatasetWorkspaceState['joinedDevices'][number];
type ChangePermission = NonNullable<OperatorDatasetWorkspaceActions['onSetDeviceAccess']>;

function DevicePermissions({
  devices,
  busy,
  change,
}: {
  devices: Device[];
  busy: boolean;
  change: ChangePermission;
}) {
  const picker = useRef<HTMLDivElement>(null);
  const [selectedId, select] = useState('');
  const [now, setNow] = useState(Date.now);
  const sorted = [...devices].sort(
    (a, b) =>
      a.displayName.localeCompare(b.displayName, undefined, { numeric: true }) ||
      a.deviceId.localeCompare(b.deviceId)
  );
  const managers: Device[] = [];
  const scouts: Device[] = [];
  let nextExpiry = Infinity;
  for (const device of sorted) {
    const expiry = device.management?.expiresAt ?? Infinity;
    if (device.management && expiry > now) {
      managers.push(device);
      nextExpiry = Math.min(nextExpiry, expiry);
    } else scouts.push(device);
  }
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, nextExpiry - Date.now()));
    return () => window.clearTimeout(timer);
  }, [nextExpiry]);
  if (!devices.length) return <p>No devices have joined yet.</p>;
  const selected = sorted.find(d => d.deviceId === selectedId);
  const enabled = selected && managers.includes(selected);
  const label = (device: Device) =>
    device.displayName +
    ' (' +
    device.deviceId.slice(-6) +
    ')' +
    (device.isThisDevice ? ' · This device' : '');
  return (
    <>
      <div ref={picker} className="grid scroll-mt-20 gap-2">
        <Label htmlFor="permission-device">Device to manage</Label>
        <OperatorSelect
          id="permission-device"
          sheetTitle="Device to manage"
          value={selected?.deviceId ?? ''}
          placeholder="Select a joined device"
          disabled={busy}
          onValueChange={select}
          options={sorted.map(device => ({ value: device.deviceId, label: label(device) }))}
        />
      </div>
      {selected && (
        <DevicePermission
          key={JSON.stringify([selected.deviceId, enabled, selected.isThisDevice])}
          device={enabled ? selected : { ...selected, management: undefined }}
          busy={busy}
          change={change}
        />
      )}
      <div className="grid items-start gap-3 md:grid-cols-2">
        {(
          [
            ['Can manage data', managers],
            ['Scouting only', scouts],
          ] as const
        ).map(([name, group]) => (
          <details key={name} open className="min-w-0 rounded-lg border">
            <summary className="cursor-pointer p-3 text-sm font-semibold">
              {name} ({group.length})
            </summary>
            {group.length ? (
              <ul className="max-h-56 overflow-y-auto border-t p-1">
                {group.map(device => (
                  <li key={device.deviceId}>
                    <button
                      type="button"
                      disabled={busy}
                      aria-pressed={selectedId === device.deviceId}
                      className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-3 text-left text-sm hover:bg-muted aria-pressed:bg-muted aria-pressed:font-semibold"
                      onClick={() => {
                        select(device.deviceId);
                        picker.current?.scrollIntoView?.({ block: 'nearest' });
                      }}
                    >
                      <span className="[overflow-wrap:anywhere]">
                        {device.displayName}
                        {device.isThisDevice && (
                          <span className="block text-xs text-muted-foreground">This device</span>
                        )}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {device.deviceId.slice(-6)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-3 pb-3 text-sm text-muted-foreground">No devices</p>
            )}
          </details>
        ))}
      </div>
    </>
  );
}

function DevicePermission({
  device,
  busy,
  change,
}: {
  device: Device;
  busy: boolean;
  change: ChangePermission;
}) {
  const [confirm, setConfirm] = useState(false);
  const [duration, setDuration] = useState('8');
  const enabled = !!device.management;
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <div>
        <h3 className="font-semibold [overflow-wrap:anywhere]">{device.displayName}</h3>
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          Device ID {device.deviceId}
        </p>
        {device.joinedAt !== undefined && (
          <p className="mt-1 text-sm text-muted-foreground">
            Joined {new Date(device.joinedAt).toLocaleString()}
          </p>
        )}
      </div>
      <p className="text-sm">
        {enabled
          ? device.management?.expiresAt
            ? 'Can manage data until ' + new Date(device.management.expiresAt).toLocaleString()
            : 'Can manage data'
          : 'Scouting only'}
      </p>
      {device.isThisDevice && (
        <>
          <p className="text-sm text-muted-foreground">
            You’re also scouting on <strong>this device</strong>. Your owner account already lets
            you manage data in Manage Sync.
          </p>
          {(confirm || enabled) && (
            <Alert className="border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle className="leading-snug">Access continues after sign-out</AlertTitle>
              <AlertDescription className="mt-1">
                {confirm ? 'If you grant access, anyone' : 'Anyone'} using this browser can delete
                shared records and disconnect devices from My Device, even after you sign out as
                owner.
              </AlertDescription>
            </Alert>
          )}
        </>
      )}
      {enabled ? (
        <Button variant="outline" disabled={busy} onClick={() => change(device.deviceId, false)}>
          Remove permission
        </Button>
      ) : confirm ? (
        <>
          <div className="grid gap-2">
            <Label htmlFor="permission-duration">Permission duration</Label>
            <OperatorSelect
              id="permission-duration"
              value={duration}
              placeholder="Select a duration"
              disabled={busy}
              onValueChange={setDuration}
              options={[
                { value: '8', label: '8 hours' },
                { value: '24', label: '24 hours' },
                { value: '0', label: 'Until I remove permission' },
              ]}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => change(device.deviceId, true, Number(duration))}>
              Confirm access
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <Button variant="outline" disabled={busy} onClick={() => setConfirm(true)}>
          Allow managing data
        </Button>
      )}
    </section>
  );
}
