import { useMemo, useState, type ReactNode } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert';
import { Badge } from '@/core/components/ui/badge';
import {
  createRemoteSyncUtilitiesBinding,
  type RemoteSyncUtilitiesBinding,
} from '@/remoteSyncComposition';
import { OperatorDatasetWorkspace } from './OperatorDatasetWorkspace';
import { UtilitiesAccessBootstrapPanel } from './UtilitiesAccessBootstrapPanel';
import { createBrowserUtilitiesOperatorService } from './browserUtilitiesOperatorService';
import { createBrowserUtilitiesRecoveryAgentPort } from './browserUtilitiesRecoveryAgentPort';
import { useOperatorDatasetWorkspaceController } from './useOperatorDatasetWorkspaceController';
import { useUtilitiesAccessBootstrapController } from './useUtilitiesAccessBootstrapController';
import type {
  UtilitiesOperatorService,
  UtilitiesRecoveryAgentPort,
} from './utilitiesOperatorService';

const OPERATOR_DEVICE_KEY = 'maneuver.utilities.operatorDeviceId';

export function UtilitiesApp() {
  const binding = useMemo(() => createRemoteSyncUtilitiesBinding(), []);
  const [operatorDeviceId] = useState(getOrCreateOperatorDeviceId);

  if (!binding) {
    return (
      <UtilitiesShell>
        <Alert variant="destructive">
          <AlertTitle>Remote sync backend is not configured</AlertTitle>
          <AlertDescription>
            Configure the supported Remote sync backend before opening Maneuver Utilities.
          </AlertDescription>
        </Alert>
      </UtilitiesShell>
    );
  }

  return <ConfiguredUtilitiesApp binding={binding} operatorDeviceId={operatorDeviceId} />;
}

function ConfiguredUtilitiesApp({
  binding,
  operatorDeviceId,
}: {
  binding: RemoteSyncUtilitiesBinding;
  operatorDeviceId: string;
}) {
  const service = useMemo(
    () => createBrowserUtilitiesOperatorService(binding, operatorDeviceId),
    [binding, operatorDeviceId]
  );
  const recoveryPort = useMemo(
    () =>
      createBrowserUtilitiesRecoveryAgentPort(binding, {
        actorDeviceId: operatorDeviceId,
        actorDisplayName: 'Maneuver Utilities operator',
      }),
    [binding, operatorDeviceId]
  );
  const access = useUtilitiesAccessBootstrapController({
    auth: binding,
    service,
    recoveryPort,
    operatorDeviceId,
  });

  return (
    <UtilitiesShell>
      <header className="flex flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-start md:justify-between">
        <div>
          <Badge variant="outline">Maneuver Utilities</Badge>
          <h1 className="mt-2 text-3xl font-semibold md:text-4xl">Remote sync operator</h1>
          <p className="mt-2 max-w-3xl text-sm text-muted-foreground md:text-base">
            Create and reopen Team datasets outside the scouting app. Operator identity,
            joined-device Cleanup authority, and server-local recovery remain separate capabilities.
          </p>
        </div>
        <dl className="grid min-w-64 gap-2 rounded-md border border-border p-3 text-sm">
          <Summary label="Backend" value={binding.connectionLabel} />
          <Summary label="Transport" value={binding.transportLabel} />
          <Summary label="Operator device" value={operatorDeviceId} mono />
        </dl>
      </header>

      <UtilitiesAccessBootstrapPanel state={access.state} actions={access.actions} />

      {access.state.authReady && access.state.session && (
        <OperatorWorkspaceRuntime
          key={access.state.workspaceKey}
          service={service}
          recoveryPort={recoveryPort}
          onGlobalResetAcknowledged={access.actions.onGlobalResetAcknowledged}
        />
      )}
    </UtilitiesShell>
  );
}

function OperatorWorkspaceRuntime({
  service,
  recoveryPort,
  onGlobalResetAcknowledged,
}: {
  service: UtilitiesOperatorService;
  recoveryPort: UtilitiesRecoveryAgentPort;
  onGlobalResetAcknowledged(input: { datasetId: string }): void;
}) {
  const controller = useOperatorDatasetWorkspaceController(service, recoveryPort, {
    onGlobalResetAcknowledged,
  });
  return <OperatorDatasetWorkspace state={controller.state} actions={controller.actions} />;
}

function UtilitiesShell({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen w-full min-w-0 overflow-x-hidden bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8">
        {children}
      </div>
    </main>
  );
}

function Summary({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`truncate ${mono ? 'font-mono text-xs' : 'font-medium'}`}>{value}</dd>
    </div>
  );
}

function getOrCreateOperatorDeviceId(): string {
  const existing = window.localStorage.getItem(OPERATOR_DEVICE_KEY);
  if (existing) return existing;
  const created = crypto.randomUUID();
  window.localStorage.setItem(OPERATOR_DEVICE_KEY, created);
  return created;
}
