import type { ReactNode } from 'react';
import { Copy, Database, Download, KeyRound, LogIn, LogOut, QrCode } from 'lucide-react';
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
import { Input } from '@/core/components/ui/input';
import { Label } from '@/core/components/ui/label';
import { Textarea } from '@/core/components/ui/textarea';
import type {
  UtilitiesAccessBootstrapActions,
  UtilitiesAccessBootstrapState,
} from './useUtilitiesAccessBootstrapController';

export function UtilitiesAccessBootstrapPanel({
  state,
  actions,
}: {
  state: UtilitiesAccessBootstrapState;
  actions: UtilitiesAccessBootstrapActions;
}) {
  return (
    <>
      {state.status && (
        <Alert>
          <AlertTitle>Utilities status</AlertTitle>
          <AlertDescription>{state.status}</AlertDescription>
        </Alert>
      )}
      {state.error && (
        <Alert variant="destructive">
          <AlertTitle>Utilities action blocked</AlertTitle>
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}

      {!state.authReady ? (
        <p className="text-sm text-muted-foreground">Checking operator session...</p>
      ) : !state.session ? (
        <OperatorSignIn state={state} actions={actions} />
      ) : (
        <>
          <AuthenticatedOperator state={state} actions={actions} />
          <DatasetCreationCard state={state} actions={actions} />
        </>
      )}
    </>
  );
}

function OperatorSignIn({
  state,
  actions,
}: {
  state: UtilitiesAccessBootstrapState;
  actions: UtilitiesAccessBootstrapActions;
}) {
  return (
    <Card className="rounded-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <LogIn className="size-5" /> Operator sign-in
        </CardTitle>
        <CardDescription>
          Hosted deployments use the team-managed Google account. Emulator-only email/password
          controls never create hosted accounts.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Button type="button" disabled={state.authBusy} onClick={actions.onSignInWithGoogle}>
          <LogIn /> Sign in with Google
        </Button>
        {state.authEmulatorEnabled && (
          <div className="grid gap-4 rounded-md border border-border p-4 md:grid-cols-2">
            <Field label="Emulator operator email" htmlFor="operator-email">
              <Input
                id="operator-email"
                type="email"
                autoComplete="username"
                value={state.email}
                disabled={state.authBusy}
                onChange={event => actions.onEmailChange(event.target.value)}
              />
            </Field>
            <Field label="Emulator operator password" htmlFor="operator-password">
              <Input
                id="operator-password"
                type="password"
                autoComplete="current-password"
                value={state.password}
                disabled={state.authBusy}
                onChange={event => actions.onPasswordChange(event.target.value)}
              />
            </Field>
            <Button
              type="button"
              variant="outline"
              disabled={state.authBusy || !state.email.trim() || !state.password}
              onClick={actions.onSignInWithEmailPassword}
            >
              Sign in to emulator
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={state.authBusy || !state.email.trim() || state.password.length < 6}
              onClick={actions.onCreateEmulatorOperator}
            >
              Create emulator operator
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function AuthenticatedOperator({
  state,
  actions,
}: {
  state: UtilitiesAccessBootstrapState;
  actions: UtilitiesAccessBootstrapActions;
}) {
  const session = state.session;
  if (!session) return null;
  return (
    <Card className="rounded-md">
      <CardHeader className="gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <CardTitle>Authenticated operator</CardTitle>
          <CardDescription>
            This non-anonymous identity owns Team datasets. It does not grant scout or Cleanup
            authority.
          </CardDescription>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={state.authBusy}
          onClick={actions.onSignOut}
        >
          <LogOut /> Sign out
        </Button>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <Summary label="UID" value={session.uid} mono />
          <Summary label="Name" value={session.displayName ?? 'Not provided'} />
          <Summary label="Email" value={session.email ?? 'Not provided'} />
        </dl>
      </CardContent>
    </Card>
  );
}

function DatasetCreationCard({
  state,
  actions,
}: {
  state: UtilitiesAccessBootstrapState;
  actions: UtilitiesAccessBootstrapActions;
}) {
  return (
    <Card className="rounded-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Database className="size-5" /> Create Team dataset
        </CardTitle>
        <CardDescription>
          Dataset identity is operator-owned. Creation records both join and Cleanup credential
          metadata; only the join artifact is distributable until a target device has joined.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5 lg:grid-cols-2">
        <form
          className="grid content-start gap-4"
          onSubmit={event => {
            event.preventDefault();
            actions.onCreateDataset();
          }}
        >
          <Field label="Dataset name" htmlFor="dataset-name">
            <Input
              id="dataset-name"
              value={state.datasetDisplayName}
              disabled={state.datasetBusy}
              onChange={event => actions.onDatasetDisplayNameChange(event.target.value)}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Team number" htmlFor="team-number">
              <Input
                id="team-number"
                inputMode="numeric"
                value={state.teamNumber}
                disabled={state.datasetBusy}
                onChange={event => actions.onTeamNumberChange(event.target.value)}
              />
            </Field>
            <Field label="Season" htmlFor="season">
              <Input
                id="season"
                inputMode="numeric"
                value={state.season}
                disabled={state.datasetBusy}
                onChange={event => actions.onSeasonChange(event.target.value)}
              />
            </Field>
          </div>
          <Field label="Recommended Event keys" htmlFor="event-keys">
            <Input
              id="event-keys"
              value={state.recommendedEventKeys}
              disabled={state.datasetBusy}
              placeholder="2026miket, 2026oncmp"
              onChange={event => actions.onRecommendedEventKeysChange(event.target.value)}
            />
          </Field>
          <Button type="submit" disabled={state.datasetBusy || !state.datasetDisplayName.trim()}>
            <KeyRound />
            {state.datasetBusy ? 'Creating...' : 'Create dataset and access credentials'}
          </Button>
        </form>

        {state.created ? (
          <section className="grid gap-3 rounded-md border border-border p-4">
            <div className="flex flex-col items-center gap-2">
              <div
                role="img"
                aria-label="New Team dataset join artifact QR code"
                className="bg-white p-2"
              >
                <QRCodeSVG
                  value={state.created.joinArtifact.json}
                  size={208}
                  level="M"
                  includeMargin
                />
              </div>
              <p className="text-sm font-medium">{state.created.dataset.displayName}</p>
              <p className="font-mono text-xs text-muted-foreground">
                {state.created.joinArtifact.credentialId}
              </p>
            </div>
            <Alert variant="destructive">
              <AlertTitle>Save this artifact now</AlertTitle>
              <AlertDescription>
                Its admission secret is held only in memory and cannot be recovered after this
                session.
              </AlertDescription>
            </Alert>
            <Textarea
              aria-label="New Team dataset join artifact JSON"
              className="min-h-40 resize-y font-mono text-xs"
              readOnly
              value={state.created.joinArtifact.json}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={actions.onCopyCreatedJoinArtifact}>
                <Copy /> Copy join artifact
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={actions.onDownloadCreatedJoinArtifact}
              >
                <Download /> Download join artifact
              </Button>
            </div>
          </section>
        ) : (
          <div className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            <QrCode className="size-8" />
            The newly created join artifact appears here for immediate secure distribution.
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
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
