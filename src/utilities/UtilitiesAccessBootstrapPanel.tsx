import { CreateFromBackup, type ImportRecovery } from './CreateFromBackup';
import { useEffect, useRef, useState, type ReactNode } from 'react';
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
import { SyncEventSelector } from '@/core/components/remote-sync/SyncEventSelector';
import type {
  UtilitiesAccessBootstrapActions,
  UtilitiesAccessBootstrapState,
} from './useUtilitiesAccessBootstrapController';

export function UtilitiesAccessBootstrapPanel({
  state,
  actions,
  destination,
  recovery,
}: {
  recovery?: ImportRecovery;
  destination?: string;
  state: UtilitiesAccessBootstrapState;
  actions: UtilitiesAccessBootstrapActions;
}) {
  return (
    <>
      {state.status && (
        <Alert>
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

      {!state.authReady ? (
        <p className="text-sm text-muted-foreground">Checking if you’re signed in…</p>
      ) : !state.session ? (
        <OperatorSignIn state={state} actions={actions} />
      ) : (
        <>
          <AuthenticatedOperator state={state} actions={actions} />
          <a
            className="flex min-h-11 items-center justify-center rounded-md border px-3 text-center text-sm font-medium"
            href="#owned-datasets"
          >
            Already have a team space? Find your invite
          </a>
          <DatasetCreationCard
            key={state.workspaceKey}
            state={state}
            actions={actions}
            destination={destination}
            recovery={recovery}
          />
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
          <LogIn className="size-5" /> Sign in to manage your team
        </CardTitle>
        <CardDescription>
          {state.authEmulatorEnabled
            ? 'You’re in test mode. First time here? Enter a made-up email and a test password with at least 6 characters, then choose Create test account.'
            : 'Use your team’s Google account. Scouts can join from My Device without signing in.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Button type="button" disabled={state.authBusy} onClick={actions.onSignInWithGoogle}>
          <LogIn /> Sign in with Google
        </Button>
        {state.authEmulatorEnabled && (
          <div className="grid gap-3 border-t border-border pt-4 md:grid-cols-2 md:gap-4 md:rounded-md md:border md:p-4">
            <Field label="Test email" htmlFor="operator-email">
              <Input
                id="operator-email"
                type="email"
                autoComplete="username"
                value={state.email}
                disabled={state.authBusy}
                onChange={event => actions.onEmailChange(event.target.value)}
              />
            </Field>
            <Field label="Test password" htmlFor="operator-password">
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
              Sign in to test account
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={state.authBusy || !state.email.trim() || state.password.length < 6}
              onClick={actions.onCreateEmulatorOperator}
            >
              Create test account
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
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <div>
          <CardTitle>Signed in</CardTitle>
          <p className="text-sm text-muted-foreground md:hidden">
            {session.email ?? session.displayName ?? session.uid}
          </p>
          <CardDescription className="hidden md:block">
            Use this account to manage your team’s invites. To scout, join from the scouting app.
          </CardDescription>
        </div>
        <Button
          type="button"
          variant="outline"
          className="shrink-0 max-md:w-auto!"
          disabled={state.authBusy}
          onClick={actions.onSignOut}
        >
          <LogOut /> Sign out
        </Button>
      </CardHeader>
      <CardContent className="hidden md:block">
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <Summary label="Account ID" value={session.uid} mono />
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
  destination,
  recovery,
}: {
  recovery?: ImportRecovery;
  destination?: string;
  state: UtilitiesAccessBootstrapState;
  actions: UtilitiesAccessBootstrapActions;
}) {
  const [importing, setImporting] = useState(false);
  const artifactRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (state.created && window.matchMedia?.('(max-width: 1023px)').matches) {
      artifactRef.current?.scrollIntoView({ block: 'start' });
    }
  }, [state.created]);

  return (
    <Card className="rounded-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Database className="size-5" /> Create a team space
        </CardTitle>
        {!importing && (
          <CardDescription>
            Give your team’s scouting data a name your scouts will recognize, like “Mustangs 2026”.
            Only the name is required.
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="grid gap-5 lg:grid-cols-2">
        {importing && destination ? (
          <CreateFromBackup
            destination={destination}
            recovery={recovery}
            busy={state.datasetBusy}
            onCreate={actions.onCreateDataset}
            onCancel={() => setImporting(false)}
          />
        ) : (
          <form
            className="grid content-start gap-4"
            onSubmit={event => {
              event.preventDefault();
              actions.onCreateDataset();
            }}
          >
            <Field label="Team space name" htmlFor="dataset-name">
              <Input
                id="dataset-name"
                value={state.datasetDisplayName}
                disabled={state.datasetBusy}
                onChange={event => actions.onDatasetDisplayNameChange(event.target.value)}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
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
            <Field label="Suggested events (optional)" htmlFor="event-keys">
              <SyncEventSelector
                id="event-keys"
                value={state.recommendedEventKeys}
                disabled={state.datasetBusy}
                onChange={actions.onRecommendedEventKeysChange}
              />
            </Field>
            <Button type="submit" disabled={state.datasetBusy || !state.datasetDisplayName.trim()}>
              <KeyRound />
              {state.datasetBusy ? 'Creating...' : 'Create space and get QR code'}
            </Button>
            {destination && (
              <Button
                type="button"
                variant="outline"
                disabled={state.datasetBusy}
                onClick={() => setImporting(true)}
              >
                Create from backup
              </Button>
            )}
          </form>
        )}

        {!importing && state.created ? (
          <section
            ref={artifactRef}
            className="grid scroll-mt-4 gap-3 rounded-md border border-border p-2 sm:p-4"
          >
            <div className="flex flex-col items-center gap-2">
              <div role="img" aria-label="QR code for scouts to join" className="bg-white p-2">
                <QRCodeSVG
                  value={state.created.joinArtifact.json}
                  size={208}
                  level="M"
                  includeMargin
                />
              </div>
              <p className="text-sm font-medium">{state.created.dataset.displayName}</p>
              <p className="text-center text-sm">
                Have each scout open Remote Sync → My Device and scan this code. If the camera
                doesn’t work, send them the invite to paste instead.
              </p>
            </div>
            <Alert>
              <AlertTitle>Need this QR code again?</AlertTitle>
              <AlertDescription>
                Sign in with this account, open your team space, and choose Show invite details.
                Anyone with the invite can join. Share it only with your team.
              </AlertDescription>
            </Alert>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={actions.onCopyCreatedJoinArtifact}>
                <Copy /> Copy invite
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={actions.onDownloadCreatedJoinArtifact}
              >
                <Download /> Download invite
              </Button>
            </div>
            <Textarea
              aria-label="Invite text for scouts"
              className="artifact-json font-mono text-xs"
              readOnly
              value={state.created.joinArtifact.json}
            />
          </section>
        ) : (
          <div className="hidden min-h-64 flex-col items-center justify-center gap-3 rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground lg:flex">
            <QrCode className="size-8" />
            Your QR code will appear here. Scouts can scan it to join your team space.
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
