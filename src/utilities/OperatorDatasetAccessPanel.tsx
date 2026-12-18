import { Copy, Download, QrCode, RefreshCw, ShieldCheck, ShieldOff } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { Button } from '@/core/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/core/components/ui/card';
import { Label } from '@/core/components/ui/label';
import { Textarea } from '@/core/components/ui/textarea';
import type {
  OperatorDatasetWorkspaceActions,
  OperatorDatasetWorkspaceState,
  OperatorJoinArtifact,
} from './operatorWorkspaceTypes';

export function OperatorDatasetAccessPanel({
  state,
  actions,
}: {
  state: OperatorDatasetWorkspaceState;
  actions: OperatorDatasetWorkspaceActions;
}) {
  const busy = Boolean(state.busyAction);

  return (
    <Card className="rounded-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-xl">
          <QrCode className="size-5" />
          Scout join artifacts
        </CardTitle>
        <CardDescription>
          Scouts scan or import these artifacts. They never need an operator account.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {state.currentJoinArtifact ? (
          <ArtifactCard
            artifact={state.currentJoinArtifact}
            kind="current"
            title="Current join artifact"
            busy={busy}
            onCopy={() => actions.onCopyJoinArtifact('current')}
            onDownload={() => actions.onDownloadJoinArtifact('current')}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            The active credential secret is intentionally unavailable after creation. Rotate it to
            issue a replacement join artifact.
          </p>
        )}

        <Alert variant="destructive">
          <AlertTitle>Replacement invalidates an active join artifact</AlertTitle>
          <AlertDescription>
            If this dataset already has an active join credential, issuing access here rotates and
            invalidates it. A freshly migrated dataset with no credential receives its initial
            artifact. Devices already joined remain connected.
          </AlertDescription>
        </Alert>
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1 size-4"
            checked={state.rotationAcknowledged}
            disabled={busy || !state.activeDataset}
            onChange={event => actions.onRotationAcknowledgedChange(event.target.checked)}
          />
          <span>I understand this may invalidate a previously distributed join artifact.</span>
        </label>
        <Button
          type="button"
          variant="destructive"
          disabled={busy || !state.activeDataset || !state.rotationAcknowledged}
          onClick={actions.onRotateJoinCredential}
          aria-label={`Issue replacement join artifact for ${state.activeDataset?.displayName ?? 'selected dataset'}`}
        >
          <RefreshCw />
          Issue replacement join artifact
        </Button>

        {state.replacementJoinArtifact && (
          <>
            <Alert>
              <AlertTitle>Replacement artifact ready</AlertTitle>
              <AlertDescription>
                Download or copy this replacement before leaving the operator workspace.
              </AlertDescription>
            </Alert>
            <ArtifactCard
              artifact={state.replacementJoinArtifact}
              kind="replacement"
              title="Replacement join artifact"
              busy={busy}
              onCopy={() => actions.onCopyJoinArtifact('replacement')}
              onDownload={() => actions.onDownloadJoinArtifact('replacement')}
            />
          </>
        )}

        <section
          className="space-y-4 border-t border-border pt-5"
          aria-labelledby="cleanup-provisioning-title"
        >
          <div>
            <h3 id="cleanup-provisioning-title" className="flex items-center gap-2 font-semibold">
              <ShieldCheck className="size-4" />
              Cleanup-capable joined device
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Operator sign-in never grants destructive authority. Create a device-targeted
              artifact, then import it in the same browser session as that already joined scouting
              device.
            </p>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="cleanup-provisioning-target">Joined device to provision</Label>
            <select
              id="cleanup-provisioning-target"
              className="border-input bg-background h-9 rounded-md border px-3 text-sm"
              value={state.cleanupProvisioningTargetDeviceId}
              disabled={busy || !state.activeDataset || state.joinedDevices.length === 0}
              onChange={event =>
                actions.onCleanupProvisioningTargetDeviceIdChange(event.target.value)
              }
            >
              <option value="">Select a joined device</option>
              {state.joinedDevices.map(device => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.displayName} ({device.deviceId})
                </option>
              ))}
            </select>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={busy || !state.activeDataset || !state.cleanupProvisioningTargetDeviceId}
            onClick={actions.onCreateCleanupProvisioningArtifact}
          >
            <ShieldCheck />
            Create targeted cleanup artifact
          </Button>

          {state.cleanupProvisioningArtifact && (
            <div className="grid gap-3 rounded-md border border-border p-4">
              <Alert variant="destructive">
                <AlertTitle>Cleanup secret is visible only in this session</AlertTitle>
                <AlertDescription>
                  Transfer this artifact only to its named device. Anyone holding it can attempt to
                  provision destructive dataset authority until the credential expires or is
                  revoked.
                </AlertDescription>
              </Alert>
              <Textarea
                aria-label="Generated cleanup provisioning artifact JSON"
                className="min-h-40 resize-y font-mono text-xs"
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
                  <Copy /> Copy cleanup artifact
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={actions.onDownloadCleanupProvisioningArtifact}
                >
                  <Download /> Download cleanup artifact
                </Button>
              </div>
            </div>
          )}

          <div className="grid gap-2">
            <Label htmlFor="cleanup-provisioning-artifact-import">
              Cleanup provisioning artifact for this joined browser
            </Label>
            <Textarea
              id="cleanup-provisioning-artifact-import"
              className="min-h-32 resize-y font-mono text-xs"
              value={state.cleanupProvisioningArtifactJson}
              disabled={busy || !state.activeDataset}
              onChange={event =>
                actions.onCleanupProvisioningArtifactJsonChange(event.target.value)
              }
              placeholder="Paste the device-targeted cleanup provisioning JSON"
            />
          </div>
          {state.cleanupAuthority.state === 'ready' ? (
            <Alert>
              <AlertTitle>Cleanup authority active</AlertTitle>
              <AlertDescription>
                {state.cleanupAuthority.deviceDisplayName ?? state.cleanupAuthority.deviceId} is the
                attributed joined device for cleanup, revocation, and rejoin review
                {state.cleanupAuthority.expiresAt === undefined
                  ? '.'
                  : ` until ${new Date(state.cleanupAuthority.expiresAt).toLocaleString()}.`}
              </AlertDescription>
            </Alert>
          ) : state.cleanupAuthority.state === 'disconnect-failed' ? (
            <Alert variant="destructive">
              <AlertTitle>Cleanup disconnect must be retried</AlertTitle>
              <AlertDescription>
                {state.cleanupAuthority.message ??
                  'Remote deprovisioning failed. Retry disconnecting before using Cleanup authority again.'}
              </AlertDescription>
            </Alert>
          ) : (
            <p className="text-sm text-muted-foreground">
              Cleanup, targeted revocation, and rejoin review remain disabled until this browser
              proves joined-device Cleanup authority.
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
              <ShieldCheck /> Provision this joined browser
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
                ? 'Retry cleanup disconnect'
                : 'Disconnect cleanup authority'}
            </Button>
          </div>
        </section>
      </CardContent>
    </Card>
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
        <Label htmlFor={`${kind}-join-artifact`}>{title} JSON</Label>
        <Textarea
          id={`${kind}-join-artifact`}
          className="min-h-48 resize-y font-mono text-xs"
          readOnly
          value={artifact.json}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onCopy}>
            <Copy />
            Copy {kind} join artifact
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={onDownload}>
            <Download />
            Download {kind} join artifact
          </Button>
        </div>
      </div>
    </section>
  );
}
