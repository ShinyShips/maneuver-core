import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  createRemoteSyncRuntime,
  type RemoteSyncRunResult,
  type RemoteSyncRuntime,
  type RemoteSyncRuntimeState,
} from '@/core/sync/remoteSyncRuntime';

export interface RemoteSyncRuntimeContextValue {
  state: RemoteSyncRuntimeState;
  runNow(): Promise<RemoteSyncRunResult | null>;
}

const fallbackRuntime = createRemoteSyncRuntime();
const RemoteSyncRuntimeContext = createContext<RemoteSyncRuntimeContextValue>({
  state: fallbackRuntime.getState(),
  runNow: () => fallbackRuntime.runNow(),
});

export function RemoteSyncRuntimeProvider({ children }: { children: ReactNode }) {
  const runtimeRef = useRef<RemoteSyncRuntime | null>(null);
  if (!runtimeRef.current) {
    runtimeRef.current = createRemoteSyncRuntime();
  }
  const runtime = runtimeRef.current;
  const [state, setState] = useState(() => runtime.getState());

  useEffect(() => {
    const unsubscribe = runtime.subscribe(setState);
    runtime.start();
    setState(runtime.getState());

    return () => {
      unsubscribe();
      runtime.stop();
    };
  }, [runtime]);

  const runNow = useCallback(() => runtime.runNow(), [runtime]);
  const value = useMemo(() => ({ state, runNow }), [runNow, state]);

  return (
    <RemoteSyncRuntimeContext.Provider value={value}>
      {children}
    </RemoteSyncRuntimeContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useRemoteSyncRuntime(): RemoteSyncRuntimeContextValue {
  return useContext(RemoteSyncRuntimeContext);
}
