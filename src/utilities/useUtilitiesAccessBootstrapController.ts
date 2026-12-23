import type { BrowserBackup } from '@/core/sync/browserBackup';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  RemoteSyncOperatorSession,
  RemoteSyncUtilitiesBinding,
} from '@/remoteSyncComposition';
import { defaultOperatorBrowserEffects } from './operatorBrowserEffects';
import type {
  CreatedOperatorDataset,
  OperatorBrowserEffects,
  UtilitiesOperatorService,
  UtilitiesRecoveryAgentPort,
} from './utilitiesOperatorService';

export type UtilitiesOperatorAuthPort = Pick<
  RemoteSyncUtilitiesBinding,
  | 'authEmulatorEnabled'
  | 'getCurrentSession'
  | 'observeSession'
  | 'signInWithGoogle'
  | 'signInWithEmailPassword'
  | 'createEmulatorOperator'
  | 'signOut'
>;

export interface UtilitiesAccessBootstrapState {
  authReady: boolean;
  session: RemoteSyncOperatorSession | null;
  authEmulatorEnabled: boolean;
  email: string;
  password: string;
  authBusy: boolean;
  datasetDisplayName: string;
  teamNumber: string;
  season: string;
  recommendedEventKeys: string;
  datasetBusy: boolean;
  created: CreatedOperatorDataset | null;
  status?: string;
  error?: string;
  workspaceKey: number;
}

export interface UtilitiesAccessBootstrapActions {
  onEmailChange(value: string): void;
  onPasswordChange(value: string): void;
  onSignInWithGoogle(): void;
  onSignInWithEmailPassword(): void;
  onCreateEmulatorOperator(): void;
  onSignOut(): void;
  onDatasetDisplayNameChange(value: string): void;
  onTeamNumberChange(value: string): void;
  onSeasonChange(value: string): void;
  onRecommendedEventKeysChange(value: string): void;
  onCreateDataset(backup?: BrowserBackup, resumeImportId?: string): void;
  onCopyCreatedJoinArtifact(): void;
  onDownloadCreatedJoinArtifact(): void;
  onGlobalResetAcknowledged: UtilitiesOperatorService['acknowledgeGlobalReset'];
  onInviteReplaced(datasetId: string): void;
}

export interface UtilitiesAccessBootstrapController {
  state: UtilitiesAccessBootstrapState;
  actions: UtilitiesAccessBootstrapActions;
}

export interface UtilitiesAccessBootstrapControllerOptions {
  auth: UtilitiesOperatorAuthPort;
  service: UtilitiesOperatorService;
  recoveryPort: UtilitiesRecoveryAgentPort;
  operatorDeviceId: string;
  browserEffects?: OperatorBrowserEffects;
}

export function useUtilitiesAccessBootstrapController({
  auth,
  service,
  recoveryPort,
  operatorDeviceId,
  browserEffects = defaultOperatorBrowserEffects,
}: UtilitiesAccessBootstrapControllerOptions): UtilitiesAccessBootstrapController {
  const initialSession = useMemo(() => auth.getCurrentSession(), [auth]);
  const [state, setState] = useState<UtilitiesAccessBootstrapState>(() => ({
    authReady: false,
    session: initialSession,
    authEmulatorEnabled: auth.authEmulatorEnabled,
    email: 'operator@maneuver.local',
    password: '',
    authBusy: false,
    datasetDisplayName: 'Team scouting',
    teamNumber: '',
    season: new Date().getFullYear().toString(),
    recommendedEventKeys: '',
    datasetBusy: false,
    created: null,
    workspaceKey: 0,
  }));
  const mountedRef = useRef(true);
  const observedOperatorUidRef = useRef(initialSession?.uid ?? null);
  const sessionRevisionRef = useRef(0);
  const authActionRevisionRef = useRef(0);
  const createdArtifactRevisionRef = useRef(0);
  const createdRef = useRef<CreatedOperatorDataset | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRevisionRef.current += 1;
      authActionRevisionRef.current += 1;
      createdArtifactRevisionRef.current += 1;
    };
  }, []);

  useEffect(() => {
    let active = true;
    let observationRevision = 0;
    let pendingSensitiveClear: Promise<void> | null = null;

    const unsubscribe = auth.observeSession(next => {
      if (!active) return;
      const previousUid = observedOperatorUidRef.current;
      const nextUid = next?.uid ?? null;
      observedOperatorUidRef.current = nextUid;
      const revision = ++observationRevision;

      if (previousUid && previousUid !== nextUid) {
        sessionRevisionRef.current += 1;
        authActionRevisionRef.current += 1;
        createdArtifactRevisionRef.current += 1;
        createdRef.current = null;
        setState(current => ({
          ...current,
          authReady: false,
          session: null,
          authBusy: false,
          password: '',
          datasetBusy: false,
          created: null,
          status: undefined,
          error: undefined,
          workspaceKey: current.workspaceKey + 1,
        }));
        recoveryPort.clearSensitiveState();
        pendingSensitiveClear = service.clearSensitiveState().catch(() => {
          if (active && revision === observationRevision) {
            setState(current => ({
              ...current,
              error: 'You signed out, but the server couldn’t remove this device’s permission.',
            }));
          }
        });
      }

      const clearBarrier = pendingSensitiveClear;
      if (clearBarrier) {
        setState(current => ({ ...current, authReady: false }));
        void clearBarrier.finally(() => {
          if (!active || revision !== observationRevision) return;
          pendingSensitiveClear = null;
          setState(current => ({ ...current, session: next, authReady: true }));
        });
        return;
      }

      setState(current => ({ ...current, session: next, authReady: true }));
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [auth, recoveryPort, service]);

  const runAuthAction = useCallback(
    async (
      operation: () => Promise<RemoteSyncOperatorSession>,
      successMessage: string
    ): Promise<void> => {
      const revision = ++authActionRevisionRef.current;
      setState(current => ({
        ...current,
        authBusy: true,
        error: undefined,
        status: undefined,
      }));
      try {
        const next = await operation();
        if (!mountedRef.current || revision !== authActionRevisionRef.current) return;
        observedOperatorUidRef.current = next.uid;
        setState(current => ({
          ...current,
          session: next,
          status: successMessage,
          workspaceKey: current.workspaceKey + 1,
        }));
      } catch (error) {
        if (!mountedRef.current || revision !== authActionRevisionRef.current) return;
        setState(current => ({
          ...current,
          error: errorMessage(error, 'We couldn’t sign you in. Try again.'),
        }));
      } finally {
        if (mountedRef.current && revision === authActionRevisionRef.current) {
          setState(current => ({ ...current, password: '', authBusy: false }));
        }
      }
    },
    []
  );

  const signOut = useCallback(async (): Promise<void> => {
    const revision = ++authActionRevisionRef.current;
    sessionRevisionRef.current += 1;
    createdArtifactRevisionRef.current += 1;
    createdRef.current = null;
    setState(current => ({
      ...current,
      authBusy: true,
      datasetBusy: false,
      created: null,
      error: undefined,
      status: undefined,
      workspaceKey: current.workspaceKey + 1,
    }));
    recoveryPort.clearSensitiveState();
    try {
      await service.clearSensitiveState();
      if (!mountedRef.current || revision !== authActionRevisionRef.current) return;
      observedOperatorUidRef.current = null;
      await auth.signOut();
      if (!mountedRef.current || revision !== authActionRevisionRef.current) return;
      setState(current => ({
        ...current,
        session: null,
        status: 'Signed out. This page no longer shows your invites.',
      }));
    } catch (error) {
      observedOperatorUidRef.current = auth.getCurrentSession()?.uid ?? null;
      if (!mountedRef.current || revision !== authActionRevisionRef.current) return;
      setState(current => ({
        ...current,
        error: errorMessage(error, 'We couldn’t sign you out. Try again.'),
      }));
    } finally {
      if (mountedRef.current && revision === authActionRevisionRef.current) {
        setState(current => ({ ...current, password: '', authBusy: false }));
      }
    }
  }, [auth, recoveryPort, service]);

  const createDataset = useCallback(
    async (backup?: BrowserBackup, resumeImportId?: string): Promise<void> => {
      const sessionRevision = sessionRevisionRef.current;
      setState(current => ({
        ...current,
        datasetBusy: true,
        error: undefined,
        status: undefined,
      }));
      try {
        if (!state.session) throw new Error('Sign in to create a team space.');
        const result = await service.createDataset(
          backup
            ? {
                displayName: backup.snapshot.dataset.displayName,
                operatorDeviceId,
                backup,
                resumeImportId,
              }
            : {
                displayName: state.datasetDisplayName.trim() || 'Team scouting',
                operatorDeviceId,
                teamNumber: parseOptionalNumber(state.teamNumber),
                season: parseOptionalNumber(state.season),
                recommendedEventKeys: parseEventKeys(state.recommendedEventKeys),
              }
        );
        if (!mountedRef.current || sessionRevision !== sessionRevisionRef.current) return;
        createdArtifactRevisionRef.current += 1;
        createdRef.current = result;
        setState(current => ({
          ...current,
          created: result,
          status: 'Your team space is ready. Share the invite with your scouts.',
          workspaceKey: current.workspaceKey + 1,
        }));
      } catch (error) {
        if (!mountedRef.current || sessionRevision !== sessionRevisionRef.current) return;
        setState(current => ({
          ...current,
          error: errorMessage(error, 'We couldn’t create your team space.'),
        }));
      } finally {
        if (mountedRef.current && sessionRevision === sessionRevisionRef.current) {
          setState(current => ({ ...current, datasetBusy: false }));
        }
      }
    },
    [operatorDeviceId, service, state]
  );

  const copyCreatedJoinArtifact = useCallback(async (): Promise<void> => {
    const created = createdRef.current;
    if (!created) {
      setState(current => ({ ...current, error: 'Create a team space first to get an invite.' }));
      return;
    }
    const revision = createdArtifactRevisionRef.current;
    try {
      await browserEffects.copyText(created.joinArtifact.json);
      if (!mountedRef.current || revision !== createdArtifactRevisionRef.current) return;
      setState(current => ({ ...current, error: undefined, status: 'Invite copied.' }));
    } catch (error) {
      if (!mountedRef.current || revision !== createdArtifactRevisionRef.current) return;
      setState(current => ({
        ...current,
        error: errorMessage(error, 'We couldn’t copy the invite. Try downloading it.'),
      }));
    }
  }, [browserEffects]);

  const downloadCreatedJoinArtifact = useCallback((): void => {
    const created = createdRef.current;
    if (!created) {
      setState(current => ({ ...current, error: 'Create a team space first to get an invite.' }));
      return;
    }
    try {
      browserEffects.downloadText({
        fileName: `${toFileSlug(created.dataset.displayName)}-join-artifact.json`,
        text: created.joinArtifact.json,
        mediaType: 'application/json',
      });
      setState(current => ({ ...current, error: undefined, status: 'Invite downloaded.' }));
    } catch (error) {
      setState(current => ({
        ...current,
        error: errorMessage(error, 'We couldn’t download the invite. Try copying it.'),
      }));
    }
  }, [browserEffects]);

  const clearCreatedInvite = useCallback((datasetId: string, status: string): void => {
    if (createdRef.current?.dataset.datasetId !== datasetId) return;
    createdArtifactRevisionRef.current += 1;
    createdRef.current = null;
    setState(current => ({
      ...current,
      created: null,
      status,
      error: undefined,
    }));
  }, []);

  const acknowledgeGlobalReset = useCallback<UtilitiesOperatorService['acknowledgeGlobalReset']>(
    input => {
      service.acknowledgeGlobalReset(input);
      clearCreatedInvite(
        input.datasetId,
        'Everyone needs to join again. Share the new invite with your team.'
      );
    },
    [service, clearCreatedInvite]
  );

  const actions = useMemo<UtilitiesAccessBootstrapActions>(
    () => ({
      onEmailChange: email => setState(current => ({ ...current, email })),
      onPasswordChange: password => setState(current => ({ ...current, password })),
      onSignInWithGoogle: () =>
        void runAuthAction(() => auth.signInWithGoogle(), 'Signed in with your team account.'),
      onSignInWithEmailPassword: () =>
        void runAuthAction(
          () => auth.signInWithEmailPassword(state.email.trim(), state.password),
          'Signed in to your test account.'
        ),
      onCreateEmulatorOperator: () =>
        void runAuthAction(
          () => auth.createEmulatorOperator(state.email.trim(), state.password),
          'Your test account is ready. You’re signed in.'
        ),
      onSignOut: () => void signOut(),
      onDatasetDisplayNameChange: datasetDisplayName =>
        setState(current => ({ ...current, datasetDisplayName })),
      onTeamNumberChange: teamNumber => setState(current => ({ ...current, teamNumber })),
      onSeasonChange: season => setState(current => ({ ...current, season })),
      onRecommendedEventKeysChange: recommendedEventKeys =>
        setState(current => ({ ...current, recommendedEventKeys })),
      onCreateDataset: (backup, id) => void createDataset(backup, id),
      onCopyCreatedJoinArtifact: () => void copyCreatedJoinArtifact(),
      onDownloadCreatedJoinArtifact: downloadCreatedJoinArtifact,
      onGlobalResetAcknowledged: acknowledgeGlobalReset,
      onInviteReplaced: datasetId =>
        clearCreatedInvite(datasetId, 'Use the new invite under Invite scouts.'),
    }),
    [
      acknowledgeGlobalReset,
      clearCreatedInvite,
      auth,
      copyCreatedJoinArtifact,
      createDataset,
      downloadCreatedJoinArtifact,
      runAuthAction,
      signOut,
      state.email,
      state.password,
    ]
  );

  return { state, actions };
}

function parseOptionalNumber(value: string): number | undefined {
  if (!value.trim()) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`Expected a number, received "${value}".`);
  return parsed;
}

function parseEventKeys(value: string): string[] | undefined {
  const keys = value
    .split(/[\s,]+/)
    .map(key => key.trim())
    .filter(Boolean);
  return keys.length > 0 ? [...new Set(keys)] : undefined;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function toFileSlug(value: string): string {
  return value.replace(/\W+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'team-dataset';
}
