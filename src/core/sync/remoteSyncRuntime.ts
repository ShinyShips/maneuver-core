import { loadRemoteSyncConnection } from './remoteSyncConnection';
import {
  CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT,
  canonicalDocumentQueue,
} from './canonicalDocumentQueue';
import type { RemoteSyncRunResult } from './remoteSyncEngine';
import { BrokenTeamRecordsError } from './remoteSyncErrors';

export type { RemoteSyncRunResult } from './remoteSyncEngine';

export type RemoteSyncRuntimeSignal = 'online' | 'offline' | 'queue' | 'connection' | 'visibility';
export type RemoteSyncRuntimeTrigger =
  | RemoteSyncRuntimeSignal
  | 'start'
  | 'poll'
  | 'retry'
  | 'manual';

export interface RemoteSyncRuntimeEnvironment {
  isOnline(): boolean;
  isVisible(): boolean;
  subscribe(signal: RemoteSyncRuntimeSignal, listener: () => void): () => void;
}

export interface RemoteSyncRuntimeClock {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(timer: unknown): void;
}

export interface RemoteSyncRuntimeState {
  phase: 'stopped' | 'idle' | 'offline' | 'syncing' | 'error';
  trigger?: RemoteSyncRuntimeTrigger;
  lastResult?: RemoteSyncRunResult;
  error?: string;
  /** Shared records a lead must delete before sync can continue. */
  brokenRecords?: string[];
}

export interface RemoteSyncRuntime {
  start(): void;
  stop(): void;
  runNow(): Promise<RemoteSyncRunResult | null>;
  getState(): RemoteSyncRuntimeState;
  subscribe(listener: (state: RemoteSyncRuntimeState) => void): () => void;
}

export interface CreateRemoteSyncRuntimeOptions {
  environment?: RemoteSyncRuntimeEnvironment;
  clock?: RemoteSyncRuntimeClock;
  runSync?: () => Promise<RemoteSyncRunResult>;
  pollIntervalMs?: number;
  retryDelaysMs?: readonly number[];
}

export const DEFAULT_POLL_INTERVAL_MS = 360_000;
const DEFAULT_RETRY_DELAYS_MS = [1_000, 5_000, 15_000] as const;

export function createRemoteSyncRuntime(
  options: CreateRemoteSyncRuntimeOptions = {}
): RemoteSyncRuntime {
  const environment = options.environment ?? createBrowserRuntimeEnvironment();
  const clock = options.clock ?? createBrowserRuntimeClock();
  const runSync = options.runSync ?? defaultSyncRunner;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const stateListeners = new Set<(state: RemoteSyncRuntimeState) => void>();
  let state: RemoteSyncRuntimeState = { phase: 'stopped' };
  let started = false;
  let inFlight: Promise<RemoteSyncRunResult> | null = null;
  let unsubscribeSignals: (() => void)[] = [];
  let pollTimer: unknown;
  let retryTimer: unknown;
  let retryAttempt = 0;
  let followUpTrigger: RemoteSyncRuntimeTrigger | null = null;

  const publish = (nextState: RemoteSyncRuntimeState) => {
    state = nextState;
    stateListeners.forEach(listener => listener(state));
  };

  const clearPoll = () => {
    if (pollTimer !== undefined) {
      clock.clearTimeout(pollTimer);
      pollTimer = undefined;
    }
  };

  const clearRetry = () => {
    if (retryTimer !== undefined) {
      clock.clearTimeout(retryTimer);
      retryTimer = undefined;
    }
  };

  const schedulePoll = () => {
    clearPoll();
    if (!started) return;

    pollTimer = clock.setTimeout(() => {
      pollTimer = undefined;
      if (started && environment.isVisible()) {
        void requestRun('poll').catch(() => undefined);
      }
      schedulePoll();
    }, pollIntervalMs);
  };

  const scheduleRetry = () => {
    clearRetry();
    const delay = retryDelaysMs[retryAttempt];
    if (!started || delay === undefined || !loadRemoteSyncConnection()) return;

    retryAttempt += 1;
    retryTimer = clock.setTimeout(() => {
      retryTimer = undefined;
      void requestRun('retry').catch(() => undefined);
    }, delay);
  };

  const requestRun = (trigger: RemoteSyncRuntimeTrigger): Promise<RemoteSyncRunResult | null> => {
    const connection = loadRemoteSyncConnection();

    if (!connection) {
      if (started || trigger === 'manual') publish({ phase: 'idle', trigger });
      return Promise.resolve(null);
    }

    if (!environment.isOnline()) {
      if (started || trigger === 'manual') publish({ phase: 'offline', trigger });
      return Promise.resolve(null);
    }

    if (inFlight) {
      if (trigger !== 'manual') {
        followUpTrigger ??= trigger;
      }
      return inFlight;
    }

    publish({ phase: 'syncing', trigger, lastResult: state.lastResult });
    const currentRun = runSync();
    let completedSuccessfully = false;
    inFlight = currentRun;

    void currentRun
      .then(result => {
        completedSuccessfully = true;
        clearRetry();
        retryAttempt = 0;
        if (started || trigger === 'manual') {
          publish({
            phase: environment.isOnline() ? 'idle' : 'offline',
            trigger,
            lastResult: result,
          });
        }
      })
      .catch(error => {
        if (started || trigger === 'manual') {
          publish({
            phase: environment.isOnline() ? 'error' : 'offline',
            trigger,
            lastResult: state.lastResult,
            error: error instanceof Error ? error.message : 'Remote sync failed.',
            ...(error instanceof BrokenTeamRecordsError ? { brokenRecords: error.records } : {}),
          });
        }
        scheduleRetry();
      })
      .finally(() => {
        if (inFlight === currentRun) {
          inFlight = null;
          const nextTrigger = followUpTrigger;
          followUpTrigger = null;
          if (completedSuccessfully && nextTrigger && started) {
            void requestRun(nextTrigger).catch(() => undefined);
          }
        }
      });

    return currentRun;
  };

  const handleSignal = (signal: RemoteSyncRuntimeSignal) => {
    if (!started) return;

    if (signal === 'offline') {
      clearRetry();
      retryAttempt = 0;
      followUpTrigger = null;
      publish({ phase: 'offline', trigger: signal, lastResult: state.lastResult });
      return;
    }

    if (signal === 'visibility' && !environment.isVisible()) {
      return;
    }

    if (signal === 'connection' && !loadRemoteSyncConnection()) {
      clearRetry();
      retryAttempt = 0;
      publish({ phase: 'idle', trigger: signal });
      return;
    }

    if (signal === 'queue' && canonicalDocumentQueue.getHealth().pendingWrites === 0) {
      return;
    }

    clearRetry();
    retryAttempt = 0;
    void requestRun(signal).catch(() => undefined);
  };

  return {
    start() {
      if (started) return;

      started = true;
      unsubscribeSignals = (
        ['online', 'offline', 'queue', 'connection', 'visibility'] as const
      ).map(signal => environment.subscribe(signal, () => handleSignal(signal)));
      schedulePoll();
      void requestRun('start').catch(() => undefined);
    },
    stop() {
      if (!started) return;

      started = false;
      unsubscribeSignals.forEach(unsubscribe => unsubscribe());
      unsubscribeSignals = [];
      clearPoll();
      clearRetry();
      retryAttempt = 0;
      followUpTrigger = null;
      publish({ phase: 'stopped', lastResult: state.lastResult });
    },
    runNow() {
      return requestRun('manual');
    },
    getState() {
      return state;
    },
    subscribe(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
  };
}

function createBrowserRuntimeEnvironment(): RemoteSyncRuntimeEnvironment {
  return {
    isOnline: () => typeof navigator === 'undefined' || navigator.onLine,
    isVisible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
    subscribe(signal, listener) {
      if (typeof window === 'undefined') return () => undefined;

      const eventName =
        signal === 'queue'
          ? CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT
          : signal === 'connection'
            ? 'remoteSyncConnectionChanged'
            : signal === 'visibility'
              ? 'visibilitychange'
              : signal;
      const target = signal === 'visibility' && typeof document !== 'undefined' ? document : window;
      target.addEventListener(eventName, listener);
      return () => target.removeEventListener(eventName, listener);
    },
  };
}

function createBrowserRuntimeClock(): RemoteSyncRuntimeClock {
  return {
    setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
    clearTimeout: timer => globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>),
  };
}

async function defaultSyncRunner(): Promise<RemoteSyncRunResult> {
  const { syncScoutingEntries } = await import('./remoteSyncEngine');
  const result = await syncScoutingEntries();
  // Photos follow in the background, so they never hold up reports. The next sync retries.
  const { syncPitPhotos } = await import('./pitPhotoSync');
  void syncPitPhotos().catch(error => console.warn('Robot photos will sync later:', error));
  return result;
}
