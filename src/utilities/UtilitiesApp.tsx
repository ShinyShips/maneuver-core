import { useRemoteSyncConnection } from '@/core/hooks/useRemoteSyncConnection';
import { getSupportedRemoteSyncBackend } from '@/core/sync/supportedRemoteSyncBackend';
import { useMemo, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import { Link } from 'react-router-dom';
import './utilities.css';
import { Button } from '@/core/components/ui/button';
import { TeamProjectSetup } from './TeamProjectSetup';
import { readTeamProject } from './teamFirebaseProject';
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
  const [project] = useState(readTeamProject);
  const [editing, setEditing] = useState(false);
  const binding = useMemo(() => createRemoteSyncUtilitiesBinding(project), [project]);
  const [operatorDeviceId] = useState(getOrCreateOperatorDeviceId);

  if (!binding || editing) {
    return (
      <UtilitiesShell setup>
        <TeamProjectSetup
          saved={Boolean(project)}
          onCancel={binding ? () => setEditing(false) : undefined}
        />
      </UtilitiesShell>
    );
  }

  return (
    <ConfiguredUtilitiesApp
      binding={binding}
      operatorDeviceId={operatorDeviceId}
      onChangeProject={() => setEditing(true)}
    />
  );
}

function ConfiguredUtilitiesApp({
  binding,
  operatorDeviceId,
  onChangeProject,
}: {
  binding: RemoteSyncUtilitiesBinding;
  operatorDeviceId: string;
  onChangeProject(): void;
}) {
  const { connection } = useRemoteSyncConnection();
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
      <header className="flex flex-col gap-1 border-b border-border pb-2 md:flex-row md:items-start md:justify-between md:gap-4 md:pb-5">
        <div>
          <p className="max-w-3xl text-sm text-muted-foreground md:text-base">
            Create a team space, invite scouts, and manage your team’s data.
          </p>
        </div>
        <details className="group md:min-w-64">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            Connection details
            <ChevronDown className="ml-auto size-4 shrink-0 group-open:rotate-180" />
          </summary>
          <dl className="grid gap-2 pb-2 text-sm">
            <Summary label="Server" value={binding.connectionLabel} />
            <Summary label="Connection type" value={binding.transportLabel} />
            <Summary label="This device’s ID" value={operatorDeviceId} mono />
          </dl>
        </details>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          Firebase project <strong>{binding.connectionLabel}</strong>
        </p>
        {access.state.session ? (
          <p className="text-sm text-muted-foreground">Sign out to switch projects.</p>
        ) : (
          <Button
            variant="outline"
            disabled={!access.state.authReady || access.state.authBusy}
            onClick={onChangeProject}
          >
            Change Firebase project
          </Button>
        )}
      </div>
      <UtilitiesAccessBootstrapPanel
        state={access.state}
        actions={access.actions}
        destination={binding.versions?.source}
        recovery={binding.versions}
      />

      {access.state.authReady && access.state.session && (
        <OperatorWorkspaceRuntime
          key={access.state.workspaceKey}
          versions={binding.versions}
          localScout={
            connection &&
            getSupportedRemoteSyncBackend().connectionsMatch(
              connection.supportedBackend,
              binding.supportedBackendConnection
            )
              ? connection
              : undefined
          }
          service={service}
          recoveryPort={recoveryPort}
          onGlobalResetAcknowledged={access.actions.onGlobalResetAcknowledged}
          onInviteReplaced={access.actions.onInviteReplaced}
        />
      )}
    </UtilitiesShell>
  );
}

function OperatorWorkspaceRuntime({
  versions,
  localScout,
  service,
  recoveryPort,
  onGlobalResetAcknowledged,
  onInviteReplaced,
}: {
  versions?: RemoteSyncUtilitiesBinding['versions'];
  localScout?: { datasetId: string; deviceId: string };
  service: UtilitiesOperatorService;
  recoveryPort: UtilitiesRecoveryAgentPort;
  onGlobalResetAcknowledged: UtilitiesOperatorService['acknowledgeGlobalReset'];
  onInviteReplaced(datasetId: string): void;
}) {
  const controller = useOperatorDatasetWorkspaceController(service, recoveryPort, {
    onGlobalResetAcknowledged,
    onInviteReplaced,
  });
  return (
    <OperatorDatasetWorkspace
      versions={versions}
      localScout={localScout}
      state={controller.state}
      actions={controller.actions}
    />
  );
}

function UtilitiesShell({ children, setup = false }: { children: ReactNode; setup?: boolean }) {
  return (
    <div
      id="utilities-root"
      className={`flex min-w-0 flex-col gap-4 md:gap-6 ${setup ? 'mx-auto w-full max-w-2xl' : ''}`}
    >
      <Button
        asChild
        variant="ghost"
        size="sm"
        className="w-fit! self-start px-0! text-foreground!"
      >
        <Link to="/remote-sync?choose">
          <ArrowLeft aria-hidden="true" /> Back to Remote Sync
        </Link>
      </Button>
      <div className="space-y-2">
        <h1 className="text-2xl font-bold">Manage Sync</h1>
        {setup && (
          <p className="text-muted-foreground">
            Your team keeps its scouting data in its own database. Only the team lead needs to set
            this up. Scouts can join with a QR code.
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

function Summary({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`md:truncate ${mono ? 'font-mono text-xs' : 'font-medium'}`}>{value}</dd>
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
