import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const strategySnapshotCacheSource = await readFile(
  new URL('../src/core/lib/strategySnapshotCache.ts', import.meta.url),
  'utf8'
);

assert.doesNotMatch(
  strategySnapshotCacheSource,
  /(?:from\s+|import\s*\()(['"])@\/game-template\//,
  'the Framework shell strategy snapshot cache must consume yearly behavior through its interface'
);

console.log('Framework ownership contract passed.');

const appSource = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');

assert.match(appSource, /<FrameworkShell\b/, 'the app entrypoint must compose the Framework shell');
assert.doesNotMatch(
  appSource,
  /\b(?:createBrowserRouter|createRoutesFromElements|RouterProvider|Route)\b/,
  'routing belongs inside the Framework shell, not the app entrypoint'
);
assert.match(
  appSource,
  /configureScoutProfileSyncPort\(createScoutProfileSyncAdapter\(\)\)/,
  'the app entrypoint must bind the yearly Scout-profile store to the Framework sync port'
);

for (const coreProfileModule of [
  '../src/core/sync/scoutProfileDocuments.ts',
  '../src/core/sync/scoutProfileSyncPort.ts',
]) {
  const source = await readFile(new URL(coreProfileModule, import.meta.url), 'utf8');
  assert.doesNotMatch(
    source,
    /(?:from\s+|import\s*\()(['"])@\/game-template\//,
    `${coreProfileModule} must depend on the Scout-profile port instead of yearly storage`
  );
}

console.log('Thin app entrypoint contract passed.');

for (const documentationPath of ['../README.md', '../docs/FRAMEWORK_DESIGN.md']) {
  const documentation = await readFile(new URL(documentationPath, import.meta.url), 'utf8');
  assert.match(
    documentation,
    /`\/remote-sync`/,
    `${documentationPath} must document the Framework shell Remote sync route`
  );
}

console.log('Framework route documentation contract passed.');

for (const joinedRemoteSyncUiPath of [
  '../src/core/components/remote-sync/JoinedRemoteSyncWorkspace.tsx',
  '../src/core/components/remote-sync/JoinedDatasetSessionWorkspace.tsx',
  '../src/core/components/remote-sync/CleanupAuthorityWorkspace.tsx',
  '../src/core/components/remote-sync/RejoinRecoveryWorkspace.tsx',
]) {
  const source = await readFile(new URL(joinedRemoteSyncUiPath, import.meta.url), 'utf8');
  assert.doesNotMatch(
    source,
    /\.firebase\b|\bprojectId\b/,
    `${joinedRemoteSyncUiPath} must use Maneuver-owned workflows instead of backend identity`
  );
}

console.log('Backend-neutral joined-device UI contract passed.');
