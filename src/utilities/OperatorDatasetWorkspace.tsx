import { BrowserRecoveryPanel } from './BrowserRecoveryPanel';
import type { BrowserRestoreStore } from '@/core/sync/browserRestore';
import { useRef } from 'react';
import { Activity, Database, QrCode, RefreshCw } from 'lucide-react';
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
import { Label } from '@/core/components/ui/label';
import { OperatorSelect } from './OperatorSelect';
import { OperatorDatasetAccessPanel } from './OperatorDatasetAccessPanel';
import { OperatorDatasetMaintenancePanel } from './OperatorDatasetMaintenancePanel';
import { OperatorRejoinRecoveryPanel } from './OperatorRejoinRecoveryPanel';
import { OperatorSnapshotRecoveryPanel } from './OperatorSnapshotRecoveryPanel';
import type {
  OperatorDatasetWorkspaceActions,
  OperatorDatasetWorkspaceState,
} from './operatorWorkspaceTypes';

export type {
  ActiveTeamDatasetSummary,
  ImportedOperatorSnapshot,
  LocalRecoveryAgentStatus,
  OperatorDatasetHealth,
  OperatorCleanupAuthorityState,
  OperatorCleanupProvisioningArtifact,
  OperatorDatasetWorkspaceActions,
  OperatorDatasetWorkspaceState,
  OperatorJoinedDevice,
  OperatorJoinArtifact,
  OperatorRecoveryDecision,
  OperatorRejoinBatchSummary,
  OperatorRejoinPreview,
  OperatorRejoinPreviewEntry,
  OperatorSnapshotSummary,
  OwnedTeamDatasetSummary,
} from './operatorWorkspaceTypes';

export function OperatorDatasetWorkspace({
  versions,
  localScout,
  state: workspace,
  actions,
}: {
  versions?: BrowserRestoreStore;
  localScout?: { datasetId: string; deviceId: string };
  state: OperatorDatasetWorkspaceState;
  actions: OperatorDatasetWorkspaceActions;
}) {
  const state =
    localScout && localScout.datasetId === workspace.activeDataset?.datasetId
      ? {
          ...workspace,
          joinedDevices: workspace.joinedDevices.map(device =>
            device.deviceId === localScout.deviceId ? { ...device, isThisDevice: true } : device
          ),
        }
      : workspace;
  const busy = Boolean(state.busyAction);
  const openPermissions = useRef<() => void>(null);
  const openBackup = useRef<() => void>(null);

  return (
    <section
      aria-labelledby="team-dataset-operations-title"
      className="w-full bg-background text-foreground"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <header className="space-y-2">
          <h2 id="team-dataset-operations-title" className="text-2xl font-semibold md:text-3xl">
            Manage a team space
          </h2>
          <p className="hidden max-w-3xl text-muted-foreground md:block">
            Open a space to check connected devices, invite scouts, or fix a problem.
          </p>
        </header>

        {state.status && (
          <Alert role="status">
            <AlertTitle>Update</AlertTitle>
            <AlertDescription>{state.status}</AlertDescription>
          </Alert>
        )}
        {state.error && (
          <Alert variant="destructive">
            <AlertTitle>Something went wrong</AlertTitle>
            <AlertDescription>{state.error}</AlertDescription>
          </Alert>
        )}

        <section
          id="owned-datasets"
          className={`grid scroll-mt-4 gap-4 ${state.activeDataset ? 'lg:grid-cols-2' : ''}`}
        >
          <Card className="rounded-md">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-xl">
                <Database className="size-5" />
                Your team spaces
              </CardTitle>
              <CardDescription>
                Choose a space you manage. If the list is empty, create one above.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="grid gap-2">
                <Label htmlFor="owned-team-dataset">Team space</Label>
                <OperatorSelect
                  id="owned-team-dataset"
                  value={state.selectedOwnedDatasetId}
                  placeholder="Choose a team space"
                  disabled={busy || state.ownedDatasets.length === 0}
                  onValueChange={actions.onSelectedOwnedDatasetIdChange}
                  options={state.ownedDatasets.map(dataset => ({
                    value: dataset.datasetId,
                    label: formatDatasetOption(dataset),
                  }))}
                />
              </div>
              <Button
                type="button"
                disabled={busy || !state.selectedOwnedDatasetId}
                onClick={actions.onReopenDataset}
              >
                <Database />
                {state.busyAction === 'reopen-dataset' ? 'Opening team space…' : 'Open team space'}
              </Button>
              {state.activeDataset && (
                <Alert role="status">
                  <AlertTitle>Now managing {state.activeDataset.displayName}</AlertTitle>
                  <AlertDescription>
                    <Button asChild variant="outline">
                      <a href="#scout-invite">
                        <QrCode />
                        {state.currentJoinArtifact || state.replacementJoinArtifact
                          ? 'Show invite details'
                          : 'Get a new invite'}
                      </a>
                    </Button>
                    <details className="w-full min-w-0 text-sm">
                      <summary className="cursor-pointer">Show team space ID</summary>
                      <code className="block rounded-md bg-muted p-3 text-xs leading-relaxed break-all">
                        {state.activeDataset.datasetId}
                      </code>
                    </details>
                  </AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>

          {state.activeDataset && (
            <Card className="rounded-md">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-xl">
                  <Activity className="size-5" />
                  Team space status
                </CardTitle>
                <CardDescription>
                  See how many devices have joined and how many records your team has saved.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Badge variant={state.health.state === 'available' ? 'default' : 'outline'}>
                    {formatHealthState(state.health.state)}
                  </Badge>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || !state.activeDataset || state.health.state === 'loading'}
                    onClick={actions.onRefreshHealth}
                  >
                    <RefreshCw />
                    Refresh status
                  </Button>
                </div>
                {state.health.state === 'available' && (
                  <dl className="grid gap-3 sm:grid-cols-2">
                    <HealthMetric label="Shared records" value={state.health.documentCount} />
                    <HealthMetric label="Joined devices" value={state.health.joinedDeviceCount} />
                    <HealthMetric label="Latest sync number" value={state.health.currentCursor} />
                    <HealthMetric
                      label="Checked"
                      value={
                        state.health.checkedAt === undefined
                          ? undefined
                          : new Date(state.health.checkedAt).toLocaleString()
                      }
                    />
                  </dl>
                )}
                {state.health.message && (
                  <p className="text-sm text-muted-foreground">{state.health.message}</p>
                )}
              </CardContent>
            </Card>
          )}
        </section>

        {state.activeDataset && (
          <>
            {versions && (
              <BrowserRecoveryPanel key={state.activeDataset.datasetId} store={versions}
                target={state.activeDataset} disabled={busy} refresh={actions.onRefreshHealth} />
            )}
            <OperatorDatasetAccessPanel state={state} actions={actions} openRef={openPermissions} />
            <OperatorDatasetMaintenancePanel
              state={state}
              actions={actions}
              onOpenPermissions={() => openPermissions.current?.()}
              onOpenBackup={() => openBackup.current?.()}
            />
            <OperatorRejoinRecoveryPanel state={state} actions={actions} />
          </>
        )}
        <OperatorSnapshotRecoveryPanel state={state} actions={actions} openRef={openBackup} />
      </div>
    </section>
  );
}

function HealthMetric({ label, value }: { label: string; value: number | string | undefined }) {
  return (
    <div className="rounded-md border border-border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-medium">{value ?? 'Unknown'}</dd>
    </div>
  );
}

function formatDatasetOption(dataset: OperatorDatasetWorkspaceState['ownedDatasets'][number]) {
  const context = [dataset.teamNumber ? `Team ${dataset.teamNumber}` : '', dataset.season ?? '']
    .filter(Boolean)
    .join(' / ');
  return context ? `${dataset.displayName} (${context})` : dataset.displayName;
}

function formatHealthState(state: OperatorDatasetWorkspaceState['health']['state']): string {
  if (state === 'available') return 'Available';
  if (state === 'unavailable') return 'Unavailable';
  if (state === 'loading') return 'Refreshing';
  return 'Not checked';
}
