import { Activity, Database, RefreshCw } from 'lucide-react';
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
  state,
  actions,
}: {
  state: OperatorDatasetWorkspaceState;
  actions: OperatorDatasetWorkspaceActions;
}) {
  const busy = Boolean(state.busyAction);

  return (
    <section
      aria-labelledby="team-dataset-operations-title"
      className="w-full bg-background text-foreground"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <header className="space-y-2">
          <Badge variant="outline">Maneuver Utilities</Badge>
          <h2 id="team-dataset-operations-title" className="text-2xl font-semibold md:text-3xl">
            Team dataset operations
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground md:text-base">
            Reopen an owned dataset, issue scout join artifacts, inspect health, and perform
            attributed operator recovery from this separate Utilities surface.
          </p>
        </header>

        {state.status && (
          <Alert>
            <AlertTitle>Operator status</AlertTitle>
            <AlertDescription>{state.status}</AlertDescription>
          </Alert>
        )}
        {state.error && (
          <Alert variant="destructive">
            <AlertTitle>Operator action blocked</AlertTitle>
            <AlertDescription>{state.error}</AlertDescription>
          </Alert>
        )}

        <section className="grid gap-4 lg:grid-cols-2">
          <Card className="rounded-md">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-xl">
                <Database className="size-5" />
                Owned Team datasets
              </CardTitle>
              <CardDescription>
                Select a dataset previously created or granted to this signed-in operator.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="grid gap-2">
                <Label htmlFor="owned-team-dataset">Owned Team dataset</Label>
                <select
                  id="owned-team-dataset"
                  className="border-input bg-background h-9 rounded-md border px-3 text-sm"
                  value={state.selectedOwnedDatasetId}
                  disabled={busy || state.ownedDatasets.length === 0}
                  onChange={event => actions.onSelectedOwnedDatasetIdChange(event.target.value)}
                >
                  <option value="">Select an owned dataset</option>
                  {state.ownedDatasets.map(dataset => (
                    <option key={dataset.datasetId} value={dataset.datasetId}>
                      {formatDatasetOption(dataset)}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                type="button"
                disabled={busy || !state.selectedOwnedDatasetId}
                onClick={actions.onReopenDataset}
              >
                <Database />
                Reopen selected Team dataset
              </Button>
              {state.activeDataset && (
                <Alert>
                  <AlertTitle>Active dataset: {state.activeDataset.displayName}</AlertTitle>
                  <AlertDescription className="font-mono text-xs">
                    {state.activeDataset.datasetId}
                  </AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>

          <Card className="rounded-md">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-xl">
                <Activity className="size-5" />
                Dataset health
              </CardTitle>
              <CardDescription>
                Refresh the current canonical and membership summary.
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
                  Refresh dataset health
                </Button>
              </div>
              {state.health.state === 'available' && (
                <dl className="grid gap-3 sm:grid-cols-2">
                  <HealthMetric label="Canonical documents" value={state.health.documentCount} />
                  <HealthMetric label="Joined devices" value={state.health.joinedDeviceCount} />
                  <HealthMetric label="Current cursor" value={state.health.currentCursor} />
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
        </section>

        <OperatorDatasetAccessPanel state={state} actions={actions} />
        <OperatorDatasetMaintenancePanel state={state} actions={actions} />
        <OperatorRejoinRecoveryPanel state={state} actions={actions} />
        <OperatorSnapshotRecoveryPanel state={state} actions={actions} />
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
