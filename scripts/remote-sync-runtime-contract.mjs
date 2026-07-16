import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

const repoRoot = process.cwd();
const workDir = path.join(repoRoot, `tmp-remote-sync-runtime-contract-${process.pid}`);
const entryPath = path.join(workDir, 'remote-sync-runtime-contract.ts');

await rm(workDir, { force: true, recursive: true });
await mkdir(workDir, { recursive: true });

await writeFile(
  entryPath,
  `
import assert from 'node:assert/strict';
import {
  MemoryStorage,
  installBrowserTestEnvironment,
} from '@/../scripts/remote-sync-test-browser-env.mjs';
import {
  createRemoteSyncRuntime,
  type RemoteSyncRuntimeEnvironment,
  type RemoteSyncRuntimeSignal,
} from '@/core/sync/remoteSyncRuntime';
import {
  CANONICAL_DOCUMENT_QUEUE_CHANGED_EVENT,
  CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT,
} from '@/core/sync/canonicalDocumentQueue';

const storage = new MemoryStorage();
installBrowserTestEnvironment(storage, { onLine: false });
storage.setItem(
  'maneuver.remoteSync.connection',
  JSON.stringify({
    datasetId: 'dataset-3314',
    datasetName: 'Mechanical Mustangs 2026',
    backend: 'firebase',
    projectId: 'maneuver-team-3314',
    firebase: { projectId: 'maneuver-team-3314' },
    credentialId: 'join-credential',
    credentialSecret: 'join-secret',
    deviceId: 'joined-device',
    deviceDisplayName: 'Scout tablet',
    eventSyncScope: { mode: 'selected', eventKeys: ['2026miket'] },
    joinedAt: 100,
    queueState: 'ready',
  })
);
storage.setItem(
  'maneuver.remoteSync.scoutingQueue',
  JSON.stringify([
    {
      id: 'dataset-3314:entry-1:upsert',
      datasetId: 'dataset-3314',
      deviceId: 'joined-device',
      documentId: 'entry-1',
      operation: 'upsert',
      queuedAt: 101,
      attempts: 0,
      document: { documentId: 'entry-1', payload: { eventKey: '2026miket' } },
    },
  ])
);

let online = false;
const listeners = new Map<RemoteSyncRuntimeSignal, Set<() => void>>();
const environment: RemoteSyncRuntimeEnvironment = {
  isOnline: () => online,
  isVisible: () => true,
  subscribe(signal, listener) {
    const signalListeners = listeners.get(signal) ?? new Set();
    signalListeners.add(listener);
    listeners.set(signal, signalListeners);
    return () => signalListeners.delete(listener);
  },
};
const emit = (signal: RemoteSyncRuntimeSignal) => {
  listeners.get(signal)?.forEach(listener => listener());
};

let nextTimerId = 1;
const timers = new Map<number, () => void>();
const clock = {
  setTimeout(callback: () => void) {
    const id = nextTimerId++;
    timers.set(id, callback);
    return id;
  },
  clearTimeout(id: unknown) {
    timers.delete(id as number);
  },
};

let resolveFirstRun!: (result: { pushedCount: number; pulledCount: number; cursor: number }) => void;
const firstRun = new Promise<{ pushedCount: number; pulledCount: number; cursor: number }>(
  resolve => {
    resolveFirstRun = resolve;
  }
);
let runCount = 0;
const runSync = () => {
  runCount += 1;
  return runCount === 1
    ? firstRun
    : Promise.resolve({ pushedCount: 1, pulledCount: 0, cursor: runCount });
};

const runtime = createRemoteSyncRuntime({ environment, clock, runSync });
runtime.start();
await settle();
assert.equal(runCount, 0, 'starting offline does not attempt Remote sync');
assert.equal(runtime.getState().phase, 'offline');

online = true;
emit('online');
await settle();
assert.equal(
  runCount,
  1,
  'reconnect signals coalesce into one sync without mounting the Remote sync page'
);

emit('queue');
emit('queue');
await settle();
assert.equal(runCount, 1, 'queue signals do not start concurrent sync runs');

resolveFirstRun({ pushedCount: 1, pulledCount: 2, cursor: 3 });
await settle();
assert.equal(runCount, 2, 'mid-flight queue signals coalesce into one follow-up sync');
assert.equal(runtime.getState().phase, 'idle');

emit('queue');
await settle();
assert.equal(runCount, 3, 'queue changes trigger background sync while online');

online = false;
emit('offline');
await settle();
assert.equal(runtime.getState().phase, 'offline', 'offline signals update runtime state explicitly');

runtime.stop();
emit('queue');
await settle();
assert.equal(runCount, 3, 'stopping the runtime removes its background listeners');
assert.equal(timers.size, 0, 'stopping the runtime clears scheduled retry and poll work');

online = true;
let rejectFailedRun!: (error: Error) => void;
const failedRun = new Promise<{ pushedCount: number; pulledCount: number; cursor: number }>(
  (_resolve, reject) => {
    rejectFailedRun = reject;
  }
);
let failedRunCount = 0;
const failureRuntime = createRemoteSyncRuntime({
  environment,
  clock,
  retryDelaysMs: [1_000],
  runSync: () => {
    failedRunCount += 1;
    return failedRunCount === 1
      ? failedRun
      : Promise.resolve({ pushedCount: 1, pulledCount: 0, cursor: failedRunCount });
  },
});
failureRuntime.start();
await settle();
assert.equal(failedRunCount, 1);
emit('queue');
rejectFailedRun(new Error('temporary failure'));
await settle();
assert.equal(
  failedRunCount,
  1,
  'an in-flight queue signal does not bypass bounded retry after the run fails'
);
assert.equal(failureRuntime.getState().phase, 'error');
assert.equal(timers.size, 2, 'a failed run retains one poll and one bounded retry timer');

const retryTimerId = Math.max(...timers.keys());
const retry = timers.get(retryTimerId);
assert.ok(retry);
timers.delete(retryTimerId);
retry();
await settle();
assert.equal(failedRunCount, 2, 'the scheduled retry performs the next sync attempt');
assert.equal(failureRuntime.getState().phase, 'idle');
failureRuntime.stop();
assert.equal(timers.size, 0);

installBrowserTestEnvironment(storage, { onLine: true });
let browserRunCount = 0;
const browserRuntime = createRemoteSyncRuntime({
  clock,
  runSync: () => {
    browserRunCount += 1;
    return Promise.resolve({ pushedCount: 0, pulledCount: 0, cursor: browserRunCount });
  },
});
browserRuntime.start();
await settle();
assert.equal(browserRunCount, 1);
window.dispatchEvent(new CustomEvent(CANONICAL_DOCUMENT_QUEUE_CHANGED_EVENT));
await settle();
assert.equal(
  browserRunCount,
  1,
  'queue lifecycle and health notifications do not start redundant sync runs'
);
window.dispatchEvent(new CustomEvent(CANONICAL_DOCUMENT_QUEUE_WORK_AVAILABLE_EVENT));
await settle();
assert.equal(browserRunCount, 2, 'new queue work starts one background sync run');
browserRuntime.stop();
assert.equal(timers.size, 0);

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}
`,
  'utf8'
);

const server = await createServer({
  appType: 'custom',
  configFile: false,
  logLevel: 'error',
  root: repoRoot,
  resolve: {
    alias: {
      '@': path.join(repoRoot, 'src'),
    },
  },
  server: {
    hmr: false,
    middlewareMode: true,
  },
});

try {
  await server.ssrLoadModule(`/${toVitePath(path.relative(repoRoot, entryPath))}`);
  console.log('Remote sync runtime contract passed.');
} finally {
  await server.close();
  await rm(workDir, { force: true, recursive: true });
}

function toVitePath(filePath) {
  return filePath.split(path.sep).join('/');
}
