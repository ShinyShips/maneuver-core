import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const providerNeutralCoreModules = [
  '../src/core/sync/types.ts',
  '../src/core/sync/remoteSyncConnection.ts',
  '../src/core/sync/remoteSyncCleanup.ts',
  '../src/core/sync/remoteSyncCleanupWorkflow.ts',
  '../src/core/sync/remoteSyncClientFactory.ts',
];

for (const modulePath of providerNeutralCoreModules) {
  const source = await readFile(new URL(modulePath, import.meta.url), 'utf8');
  assert.doesNotMatch(
    source,
    /\bfirebase\b|\bfirestore\b|\bprojectId\b/i,
    `${modulePath} must depend on the supported-backend port, not provider vocabulary`
  );
}

const typesSource = await readFile(new URL('../src/core/sync/types.ts', import.meta.url), 'utf8');
assert.doesNotMatch(
  typesSource,
  /DatasetJoinArtifact|DatasetCleanupProvisioningArtifact|DatasetOperatorRecoveryArtifact|admissionSession/,
  'provider artifacts and provider admission receipts do not belong in the core protocol types'
);
assert.match(
  typesSource,
  /export interface JoinDatasetInput\s*{[\s\S]*?datasetId:\s*string;[\s\S]*?credentialId:\s*string;[\s\S]*?credentialSecret:\s*string;/,
  'join admission receives only Maneuver dataset, credential, and device fields'
);
assert.doesNotMatch(
  typesSource.match(/export interface JoinDatasetInput\s*{[\s\S]*?\n}/)?.[0] ?? '',
  /artifact|provider|backend/i,
  'join admission must not receive a provider artifact'
);

for (const modulePath of [
  '../src/core/sync/remoteSyncEngine.ts',
  '../src/core/sync/scopedOnlineExportRead.ts',
]) {
  const source = await readFile(new URL(modulePath, import.meta.url), 'utf8');
  assert.doesNotMatch(
    source,
    /\.joinDataset\s*\(/,
    `${modulePath} must rely on the persistent joined session and require explicit rejoin on membership failure`
  );
}

const vite = await createServer({
  appType: 'custom',
  configFile: false,
  logLevel: 'error',
  root: process.cwd(),
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false },
});

const dom = new JSDOM('', { url: 'https://maneuver.test/' });
const originalWindow = globalThis.window;
const originalCustomEvent = globalThis.CustomEvent;
globalThis.window = dom.window;
globalThis.CustomEvent = dom.window.CustomEvent;

try {
  const backendPort = await vite.ssrLoadModule('/src/core/sync/supportedRemoteSyncBackend.ts');
  const connectionModule = await vite.ssrLoadModule('/src/core/sync/remoteSyncConnection.ts');
  const cleanupModule = await vite.ssrLoadModule('/src/core/sync/remoteSyncCleanup.ts');
  const clientFactory = await vite.ssrLoadModule('/src/core/sync/remoteSyncClientFactory.ts');
  const codec = await vite.ssrLoadModule('/src/core/sync/firebase/firebaseArtifactCodec.ts');
  const { getFirebaseRemoteSyncConfigFromEnv: getConfig, isFirebaseRemoteSyncConfigured } =
    await vite.ssrLoadModule('/src/core/sync/firebase/remoteSyncFirebaseConfig.ts');
  const hosted = {
    DEV: false,
    VITE_FIREBASE_PROJECT_ID: 'test-project',
    VITE_FIREBASE_API_KEY: 'test-web-key',
    VITE_FIREBASE_APP_ID: 'test-app',
    VITE_FIREBASE_AUTH_DOMAIN: 'test-project.firebaseapp.com',
  };
  const local = {
    DEV: true,
    VITE_FIREBASE_PROJECT_ID: 'maneuver-dev',
    VITE_FIREBASE_FIRESTORE_EMULATOR_HOST: '127.0.0.1',
    VITE_FIREBASE_FIRESTORE_EMULATOR_PORT: '8080',
    VITE_FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1',
    VITE_FIREBASE_AUTH_EMULATOR_PORT: '9099',
  };
  assert.equal(getConfig(hosted).firebase.projectId, 'test-project');
  assert.equal(getConfig(hosted).authEmulator, undefined);
  assert.equal(getConfig(local).authEmulator.port, 9099);
  assert.equal(getConfig(local).firestoreEmulator.port, 8080);
  assert.equal(getConfig({ ...local, DEV: false }), null);
  assert.equal(getConfig({ ...local, VITE_FIREBASE_AUTH_EMULATOR_PORT: undefined }), null);
  assert.equal(getConfig({ ...local, VITE_FIREBASE_FIRESTORE_EMULATOR_PORT: '0' }), null);
  assert.equal(isFirebaseRemoteSyncConfigured({ VITE_FIREBASE_PROJECT_ID: 'test-project' }), false);
  const { firebaseSupportedRemoteSyncBackend } = await vite.ssrLoadModule(
    '/src/core/sync/firebase/firebaseSupportedBackend.ts'
  );

  const config = {
    firebase: {
      apiKey: 'public-api-key',
      appId: 'maneuver-contract',
      projectId: 'maneuver-contract-project',
    },
    firestoreEmulator: { host: '127.0.0.1', port: 8080 },
    authEmulator: { host: '127.0.0.1', port: 9099 },
  };
  const dataset = {
    datasetId: 'dataset-1',
    displayName: 'Team 3314',
    createdAt: 1,
    createdByDeviceId: 'operator-device',
  };
  const joinCredential = {
    datasetId: dataset.datasetId,
    credentialId: 'join-1',
    credentialKind: 'join',
    secret: 'join-secret-sentinel',
    createdAt: 2,
  };
  const cleanupCredential = {
    datasetId: dataset.datasetId,
    credentialId: 'cleanup-1',
    credentialKind: 'cleanup',
    secret: 'cleanup-secret-sentinel',
    createdAt: 3,
    expiresAt: 5_000,
  };

  const v2Join = codec.serializeFirebaseJoinArtifact({
    dataset,
    credential: joinCredential,
    config,
    recommendedEventKeys: ['2026miket', '2026miket', ' 2026oncmp '],
  });
  const decodedV2Join = codec.decodeFirebaseJoinArtifact(v2Join);
  assert.equal(decodedV2Join.ok, true);
  assert.deepEqual(decodedV2Join.artifact.recommendedEventKeys, ['2026miket', '2026oncmp']);
  assert.deepEqual(Object.keys(decodedV2Join.artifact.supportedBackend.descriptor), ['payload']);

  const v1Join = JSON.stringify({
    protocolVersion: 1,
    backend: 'firebase',
    datasetId: dataset.datasetId,
    datasetName: dataset.displayName,
    credentialId: joinCredential.credentialId,
    credentialSecret: joinCredential.secret,
    firebase: config.firebase,
    firestoreEmulator: config.firestoreEmulator,
    authEmulator: config.authEmulator,
    recommendedDefaults: { scopeKey: '2026miket', queueMode: 'local-first' },
  });
  const decodedV1Join = codec.decodeFirebaseJoinArtifact(v1Join);
  assert.equal(
    decodedV1Join.ok,
    true,
    'legacy invitations remain usable only for an explicit rejoin'
  );
  assert.deepEqual(decodedV1Join.artifact.recommendedEventKeys, ['2026miket']);
  assert.equal(
    codec.firebaseConnectionsMatch(
      decodedV1Join.artifact.supportedBackend,
      decodedV2Join.artifact.supportedBackend
    ),
    true
  );

  const cleanupArtifact = codec.serializeFirebaseCleanupProvisioningArtifact({
    dataset,
    credential: cleanupCredential,
    provisionedDeviceId: 'cleanup-device',
    config,
  });
  const decodedCleanup = codec.decodeFirebaseCleanupProvisioningArtifact(cleanupArtifact);
  assert.equal(decodedCleanup.ok, true);
  assert.deepEqual(
    {
      credentialId: decodedCleanup.artifact.cleanupCredentialId,
      expiresAt: decodedCleanup.artifact.cleanupCredentialExpiresAt,
      deviceId: decodedCleanup.artifact.provisionedDeviceId,
    },
    { credentialId: 'cleanup-1', expiresAt: 5_000, deviceId: 'cleanup-device' }
  );

  const malformedEmulatorArtifact = JSON.stringify({
    ...JSON.parse(v1Join),
    firestoreEmulator: { host: '127.0.0.1', port: '8080' },
  });
  assert.equal(codec.decodeFirebaseJoinArtifact(malformedEmulatorArtifact).ok, false);

  backendPort.resetSupportedRemoteSyncBackendForTesting();
  backendPort.configureSupportedRemoteSyncBackend(firebaseSupportedRemoteSyncBackend);
  const parsedByCore = connectionModule.parseDatasetJoinArtifact(v2Join);
  assert.equal(parsedByCore.ok, true, 'core join parsing delegates to the configured backend');
  const connection = connectionModule.createRemoteSyncConnection(parsedByCore.artifact, {
    deviceDisplayName: 'Scout tablet',
  });
  connectionModule.saveRemoteSyncConnection(connection);

  const storageKey = 'maneuver.remoteSync.connection';
  const storedJson = dom.window.localStorage.getItem(storageKey);
  assert.ok(storedJson);
  assert.doesNotMatch(storedJson, /join-secret-sentinel|cleanup-secret-sentinel/);
  const stored = JSON.parse(storedJson);
  assert.deepEqual(Object.keys(stored).sort(), [
    'connectionVersion',
    'datasetId',
    'datasetName',
    'deviceDisplayName',
    'deviceId',
    'eventSyncScope',
    'joinedAt',
    'queueState',
    'supportedBackend',
  ]);
  assert.equal(stored.connectionVersion, 2);
  assert.deepEqual(Object.keys(stored.supportedBackend.descriptor), ['payload']);
  for (const key of collectObjectKeys(stored)) {
    assert.doesNotMatch(
      key,
      /credential|secret|firebase|firestore|projectId|apiKey|authEmulator/i,
      `durable connection key ${key} must not expose admission or provider configuration`
    );
  }
  assert.deepEqual(connectionModule.loadRemoteSyncConnection(), connection);

  const legacyStoredConnection = {
    datasetId: dataset.datasetId,
    datasetName: dataset.displayName,
    backend: 'firebase',
    projectId: config.firebase.projectId,
    firebase: config.firebase,
    credentialId: 'legacy-id',
    credentialSecret: 'legacy-secret-must-not-migrate',
    deviceId: 'legacy-device',
    deviceDisplayName: 'Legacy tablet',
    joinedAt: 4,
  };
  dom.window.localStorage.setItem(storageKey, JSON.stringify(legacyStoredConnection));
  assert.equal(connectionModule.loadRemoteSyncConnection(), null);
  assert.equal(
    dom.window.localStorage.getItem(storageKey),
    null,
    'a legacy secret-bearing connection is deleted and requires explicit rejoin'
  );
  assert.equal(
    firebaseSupportedRemoteSyncBackend.decodeStoredConnection(legacyStoredConnection),
    null,
    'the provider does not migrate a full legacy stored connection'
  );

  const calls = [];
  const fakeClient = {};
  const fakeConnection = { adapterId: 'contract.fake', descriptor: { tenant: 'one' } };
  const fakeBackend = {
    adapterId: 'contract.fake',
    decodeJoinArtifact(raw) {
      calls.push(['decode-join', raw]);
      return { ok: false, error: 'fake decode' };
    },
    decodeCleanupProvisioningArtifact(raw) {
      calls.push(['decode-cleanup', raw]);
      return { ok: false, error: 'fake cleanup decode' };
    },
    decodeStoredConnection(value) {
      calls.push(['decode-connection', value]);
      return value?.adapterId === 'contract.fake' ? fakeConnection : null;
    },
    createScoutClient(value) {
      calls.push(['create-client', value]);
      return fakeClient;
    },
    connectionsMatch(left, right) {
      calls.push(['match', left, right]);
      return left.descriptor.tenant === right.descriptor.tenant;
    },
    async disconnect(value) {
      calls.push(['disconnect', value]);
    },
  };

  backendPort.resetSupportedRemoteSyncBackendForTesting();
  backendPort.configureSupportedRemoteSyncBackend(fakeBackend);
  assert.equal(connectionModule.parseDatasetJoinArtifact('fake join').ok, false);
  assert.equal(cleanupModule.parseDatasetCleanupProvisioningArtifact('fake cleanup').ok, false);
  assert.equal(
    clientFactory.createScoutRemoteSyncClientForConnection({
      ...connection,
      supportedBackend: fakeConnection,
    }),
    fakeClient
  );
  assert.equal(fakeBackend.connectionsMatch(fakeConnection, fakeConnection), true);
  await fakeBackend.disconnect(fakeConnection);
  assert.deepEqual(
    calls.map(call => call[0]),
    ['decode-join', 'decode-cleanup', 'create-client', 'match', 'disconnect']
  );
  assert.throws(
    () => backendPort.configureSupportedRemoteSyncBackend({ ...fakeBackend }),
    /already configured/
  );
  assert.equal(
    backendPort.isSupportedBackendConnection({
      adapterId: 'contract.fake',
      descriptor: { tenant: 'one', nested: [true, null, 4] },
    }),
    true
  );
  assert.equal(
    backendPort.isSupportedBackendConnection({
      adapterId: 'contract.fake',
      descriptor: { invalid: Number.NaN },
    }),
    false
  );

  console.log('Remote sync supported-backend contract passed.');
} finally {
  dom.window.close();
  if (originalWindow === undefined) delete globalThis.window;
  else globalThis.window = originalWindow;
  if (originalCustomEvent === undefined) delete globalThis.CustomEvent;
  else globalThis.CustomEvent = originalCustomEvent;
  await vite.close();
}

function collectObjectKeys(value) {
  if (Array.isArray(value)) return value.flatMap(collectObjectKeys);
  if (!value || typeof value !== 'object') return [];

  return Object.entries(value).flatMap(([key, child]) => [key, ...collectObjectKeys(child)]);
}
