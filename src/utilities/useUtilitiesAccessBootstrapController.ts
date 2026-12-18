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
  onCreateDataset(): void;
  onCopyCreatedJoinArtifact(): void;
  onDownloadCreatedJoinArtifact(): void;
  onGlobalResetAcknowledged(input: { datasetId: string }): void;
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
    datasetDisplayName: 'Team dataset',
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
              error: 'The previous operator session ended, but remote deprovisioning failed.',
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
          error: errorMessage(error, 'Operator authentication failed.'),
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
        status: 'Operator signed out. In-memory access artifacts were cleared.',
      }));
    } catch (error) {
      observedOperatorUidRef.current = auth.getCurrentSession()?.uid ?? null;
      if (!mountedRef.current || revision !== authActionRevisionRef.current) return;
      setState(current => ({
        ...current,
        error: errorMessage(error, 'Operator sign-out failed.'),
      }));
    } finally {
      if (mountedRef.current && revision === authActionRevisionRef.current) {
        setState(current => ({ ...current, password: '', authBusy: false }));
      }
    }
  }, [auth, recoveryPort, service]);

  const createDataset = useCallback(async (): Promise<void> => {
    const sessionRevision = sessionRevisionRef.current;
    setState(current => ({
      ...current,
      datasetBusy: true,
      error: undefined,
      status: undefined,
    }));
    try {
      if (!state.session) throw new Error('Sign in as an operator before creating a Team dataset.');
      const result = await service.createDataset({
        displayName: state.datasetDisplayName.trim() || 'Team dataset',
        operatorDeviceId,
        teamNumber: parseOptionalNumber(state.teamNumber),
        season: parseOptionalNumber(state.season),
        recommendedEventKeys: parseEventKeys(state.recommendedEventKeys),
      });
      if (!mountedRef.current || sessionRevision !== sessionRevisionRef.current) return;
      createdArtifactRevisionRef.current += 1;
      createdRef.current = result;
      setState(current => ({
        ...current,
        created: result,
        status: 'Team dataset created. Save the join artifact before leaving this session.',
        workspaceKey: current.workspaceKey + 1,
      }));
    } catch (error) {
      if (!mountedRef.current || sessionRevision !== sessionRevisionRef.current) return;
      setState(current => ({
        ...current,
        error: errorMessage(error, 'Team dataset creation failed.'),
      }));
    } finally {
      if (mountedRef.current && sessionRevision === sessionRevisionRef.current) {
        setState(current => ({ ...current, datasetBusy: false }));
      }
    }
  }, [operatorDeviceId, service, state]);

  const copyCreatedJoinArtifact = useCallback(async (): Promise<void> => {
    const created = createdRef.current;
    if (!created) {
      setState(current => ({ ...current, error: 'No newly created join artifact is available.' }));
      return;
    }
    const revision = createdArtifactRevisionRef.current;
    try {
      await browserEffects.copyText(created.joinArtifact.json);
      if (!mountedRef.current || revision !== createdArtifactRevisionRef.current) return;
      setState(current => ({ ...current, error: undefined, status: 'Join artifact copied.' }));
    } catch (error) {
      if (!mountedRef.current || revision !== createdArtifactRevisionRef.current) return;
      setState(current => ({
        ...current,
        error: errorMessage(error, 'The join artifact could not be copied.'),
      }));
    }
  }, [browserEffects]);

  const downloadCreatedJoinArtifact = useCallback((): void => {
    const created = createdRef.current;
    if (!created) {
      setState(current => ({ ...current, error: 'No newly created join artifact is available.' }));
      return;
    }
    try {
      browserEffects.downloadText({
        fileName: `${toFileSlug(created.dataset.displayName)}-join-artifact.json`,
        text: created.joinArtifact.json,
        mediaType: 'application/json',
      });
      setState(current => ({ ...current, error: undefined, status: 'Join artifact downloaded.' }));
    } catch (error) {
      setState(current => ({
        ...current,
        error: errorMessage(error, 'The join artifact could not be downloaded.'),
      }));
    }
  }, [browserEffects]);

  const acknowledgeGlobalReset = useCallback(
    (input: { datasetId: string }): void => {
      service.acknowledgeGlobalReset(input);
      if (createdRef.current?.dataset.datasetId !== input.datasetId) return;
      createdArtifactRevisionRef.current += 1;
      createdRef.current = null;
      setState(current => ({
        ...current,
        created: null,
        status: 'Global reset acknowledged. Stale Utilities access artifacts were cleared.',
        error: undefined,
      }));
    },
    [service]
  );

  const actions = useMemo<UtilitiesAccessBootstrapActions>(
    () => ({
      onEmailChange: email => setState(current => ({ ...current, email })),
      onPasswordChange: password => setState(current => ({ ...current, password })),
      onSignInWithGoogle: () =>
        void runAuthAction(
          () => auth.signInWithGoogle(),
          'Signed in with the team operator account.'
        ),
      onSignInWithEmailPassword: () =>
        void runAuthAction(
          () => auth.signInWithEmailPassword(state.email.trim(), state.password),
          'Signed in with the emulator operator account.'
        ),
      onCreateEmulatorOperator: () =>
        void runAuthAction(
          () => auth.createEmulatorOperator(state.email.trim(), state.password),
          'Created and signed in to the emulator operator account.'
        ),
      onSignOut: () => void signOut(),
      onDatasetDisplayNameChange: datasetDisplayName =>
        setState(current => ({ ...current, datasetDisplayName })),
      onTeamNumberChange: teamNumber => setState(current => ({ ...current, teamNumber })),
      onSeasonChange: season => setState(current => ({ ...current, season })),
      onRecommendedEventKeysChange: recommendedEventKeys =>
        setState(current => ({ ...current, recommendedEventKeys })),
      onCreateDataset: () => void createDataset(),
      onCopyCreatedJoinArtifact: () => void copyCreatedJoinArtifact(),
      onDownloadCreatedJoinArtifact: downloadCreatedJoinArtifact,
      onGlobalResetAcknowledged: acknowledgeGlobalReset,
    }),
    [
      acknowledgeGlobalReset,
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
