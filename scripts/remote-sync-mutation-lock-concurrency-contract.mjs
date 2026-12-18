import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import {
  deleteApp as deleteAdminApp,
  initializeApp as initializeAdminApp,
} from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getFirestore,
  terminate,
  writeBatch,
} from 'firebase/firestore';
import { createServer } from 'vite';

const projectId = process.env.FIREBASE_PROJECT_ID || 'maneuver-dev';
const firestoreHost = process.env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST || '127.0.0.1';
const firestorePort = Number(process.env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT || 8080);
const authHost = process.env.VITE_FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1';
const authPort = Number(process.env.VITE_FIREBASE_AUTH_EMULATOR_PORT || 9099);
const firebase = {
  projectId,
  apiKey: 'local-dev-api-key',
  appId: `maneuver-${projectId}-mutation-lock-contract`,
};
const appsToDelete = [];

process.env.FIRESTORE_EMULATOR_HOST = `${firestoreHost}:${firestorePort}`;
process.env.FIREBASE_AUTH_EMULATOR_HOST = `${authHost}:${authPort}`;

const vite = await createServer({
  appType: 'custom',
  configFile: false,
  logLevel: 'error',
  root: process.cwd(),
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true },
});

const adminApp = initializeAdminApp({ projectId }, uniqueAppName('admin'));
const adminAuth = getAdminAuth(adminApp);
const adminFirestore = getAdminFirestore(adminApp);

try {
  const { FirestorePortableDatasetRecoveryStore } = await vite.ssrLoadModule(
    '/src/core/sync/firebase/firestorePortableDatasetRecoveryStore.ts'
  );
  const { FirestoreTeamDatasetMembershipStore } = await vite.ssrLoadModule(
    '/src/core/sync/firebase/firestoreTeamDatasetMembershipStore.ts'
  );
  const { FirestoreDatasetMutationOwnership } = await vite.ssrLoadModule(
    '/src/core/sync/firebase/firestoreDatasetMutationOwnership.ts'
  );

  if (process.argv[2] === '--crash-owner') {
    const [, , , datasetId, ownerUid, phase] = process.argv;
    const client = await createAuthenticatedClient({
      label: 'crash-child',
      claims: { maneuverServerLocal: true },
    });
    const store = new FirestorePortableDatasetRecoveryStore(
      client.firestore,
      createSnapshotStore(),
      ownerUid
    );
    const pause = async () => {
      process.send({ type: 'paused', userUid: client.user.uid });
      await new Promise(() => undefined);
    };
    if (phase === 'after-chunk') {
      const original = FirestoreDatasetMutationOwnership.prototype.commit;
      FirestoreDatasetMutationOwnership.prototype.commit = async function (...args) {
        const result = await original.apply(this, args);
        await pause();
        return result;
      };
    }
    await store.withSession('restore', datasetId, async session => {
      if (phase === 'after-lock') await pause();
      await session.publishRestore(createRestorePublication(datasetId, 'crashed', session.current));
    });
    throw new Error('The crash owner unexpectedly completed.');
  }

  const server = await createAuthenticatedClient({
    label: 'server',
    claims: { maneuverServerLocal: true },
  });
  const operator = await createAuthenticatedClient({ label: 'operator' });
  const snapshotStore = createSnapshotStore();
  const recoveryStore = new FirestorePortableDatasetRecoveryStore(
    server.firestore,
    snapshotStore,
    operator.user.uid
  );
  const membershipStore = new FirestoreTeamDatasetMembershipStore(server.firestore);
  const datasetId = `fresh-lock-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const lockPath = `datasets/${datasetId}/metadata/mutation_lock`;
  const entered = deferred();
  const release = deferred();

  const firstRecovery = recoveryStore.withSession('restore', datasetId, async session => {
    assert.equal(session.current.kind, 'absent');
    entered.resolve();
    await release.promise;
    return 'released';
  });

  await withTimeout(entered.promise, 'first fresh-dataset recovery lock acquisition');
  const firstLock = (await adminFirestore.doc(lockPath).get()).data();
  assert.equal(firstLock?.kind, 'restore');
  assert.equal(firstLock?.status, 'active');

  try {
    await assert.rejects(
      () => recoveryStore.withSession('restore', datasetId, async () => 'must-not-run'),
      /already has a recovery action running/u
    );

    let resetDeciderCalled = false;
    await assert.rejects(
      () =>
        membershipStore.withGlobalRejoinReset(datasetId, () => {
          resetDeciderCalled = true;
          return {
            credentialsToWrite: [],
            devicesToWrite: [],
            cleanupAuthorityDeviceIdsToClear: [],
            result: undefined,
          };
        }),
      /recovery action running/u
    );
    assert.equal(resetDeciderCalled, false);
    assert.deepEqual(
      (await adminFirestore.doc(lockPath).get()).data(),
      firstLock,
      'a competing reset must not replace the active restore lock'
    );

    await assertPermissionDenied(() =>
      createOperatorDataset(operator.firestore, operator.user.uid, datasetId)
    );
    await withTimeout(
      (async () => {
        while (
          (await adminFirestore.doc(lockPath).get()).data()?.leaseExpiresAt <=
          firstLock.leaseExpiresAt
        ) {
          await new Promise(resolve => setTimeout(resolve, 250));
        }
      })(),
      'live owner heartbeat renewal'
    );
    await assert.rejects(
      () => recoveryStore.withSession('restore', datasetId, async () => undefined),
      /recovery action running/u
    );
    console.log('Mutation ownership: live rejection and heartbeat renewal passed.');
  } finally {
    release.resolve();
    assert.equal(await firstRecovery, 'released');
  }

  assert.equal((await adminFirestore.doc(lockPath).get()).exists, false);

  let absentResetDeciderCalled = false;
  await assert.rejects(
    () =>
      membershipStore.withGlobalRejoinReset(datasetId, () => {
        absentResetDeciderCalled = true;
        return {
          credentialsToWrite: [],
          devicesToWrite: [],
          cleanupAuthorityDeviceIdsToClear: [],
          result: undefined,
        };
      }),
    /dataset not found/u
  );
  assert.equal(absentResetDeciderCalled, false);
  assert.equal(
    (await adminFirestore.doc(lockPath).get()).exists,
    false,
    'an absent reset must fail before creating a mutation lock'
  );

  await createOperatorDataset(operator.firestore, operator.user.uid, datasetId);
  assert.equal((await adminFirestore.doc(`datasets/${datasetId}`).get()).exists, true);

  for (const phase of ['after-lock', 'after-chunk']) {
    const crashDatasetId = `${datasetId}-${phase}`;
    const child = fork(
      fileURLToPath(import.meta.url),
      ['--crash-owner', crashDatasetId, operator.user.uid, phase],
      {
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        windowsHide: true,
      }
    );
    let childOutput = '';
    child.stdout.on('data', value => {
      childOutput += value;
    });
    child.stderr.on('data', value => {
      childOutput += value;
    });
    const exited = once(child, 'exit');
    try {
      const message = await withTimeout(
        Promise.race([
          once(child, 'message').then(([value]) => value),
          exited.then(() => {
            throw new Error(`Crash fixture exited early: ${childOutput}`);
          }),
        ]),
        `child ${phase}`
      );
      assert.equal(message.type, 'paused');
      await assert.rejects(
        () => recoveryStore.withSession('restore', crashDatasetId, async () => undefined),
        /recovery action running/u
      );
      child.kill();
      await withTimeout(exited, 'verified crashed owner exit');
      const crashLock = adminFirestore.doc(`datasets/${crashDatasetId}/metadata/mutation_lock`);
      assert.equal(
        (await crashLock.get()).data().status,
        'active',
        'process death bypasses in-process cleanup'
      );
      // Advance the persisted lease deadline only after verifying process death.
      // This exercises the expiry path without adding two minutes to every PR lane.
      await crashLock.update({ leaseExpiresAt: Date.now() - 1 });
      await recoveryStore.withSession('restore', crashDatasetId, async session => {
        assert.equal(session.current.kind, phase === 'after-lock' ? 'absent' : 'partial');
        await session.publishRestore(
          createRestorePublication(crashDatasetId, 'recovered', session.current)
        );
      });
      await assertPublishedLabel(crashDatasetId, 'recovered');
      assert.equal((await crashLock.get()).exists, false);
      await adminAuth.deleteUser(message.userUid);
      console.log(`Mutation ownership: process crash ${phase} recovered.`);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        await exited;
      }
    }
  }

  // Each portable publication seam is fenced: first chunk, later chunk, and
  // final dataset/cursor/event publication. A paused old owner cannot overwrite B.
  for (const blockedCommit of [1, 2, 3]) {
    const fenceDatasetId = `${datasetId}-restore-fence-${blockedCommit}`;
    await assertStaleWriterFenced(
      FirestoreDatasetMutationOwnership,
      blockedCommit,
      fenceDatasetId,
      label =>
        recoveryStore.withSession('restore', fenceDatasetId, session =>
          session.publishRestore(createRestorePublication(fenceDatasetId, label, session.current))
        ),
      () => assertPublishedLabel(fenceDatasetId, 'replacement')
    );
    console.log(`Mutation ownership: stale restore publication ${blockedCommit} fenced.`);
  }

  // Reset needs the same fencing for its first chunk and final audit/release.
  for (const blockedCommit of [1, 2]) {
    const fenceDatasetId = `${datasetId}-reset-fence-${blockedCommit}`;
    await createOperatorDataset(operator.firestore, operator.user.uid, fenceDatasetId);
    const seed = adminFirestore.batch();
    for (let index = 0; index < 401; index += 1) {
      seed.set(adminFirestore.doc(`datasets/${fenceDatasetId}/devices/device-${index}`), {
        datasetId: fenceDatasetId,
        deviceId: `device-${index}`,
        displayName: `Device ${index}`,
        authUid: `test-device-auth-${index}`,
        joinedAt: 1,
      });
    }
    await seed.commit();
    await assertStaleWriterFenced(
      FirestoreDatasetMutationOwnership,
      blockedCommit,
      fenceDatasetId,
      label =>
        membershipStore.withGlobalRejoinReset(fenceDatasetId, current =>
          createResetPlan(fenceDatasetId, label, current)
        ),
      async () => {
        const devices = await adminFirestore.collection(`datasets/${fenceDatasetId}/devices`).get();
        assert.equal(devices.size, 401);
        assert.ok(devices.docs.every(device => [111, 222].includes(device.data().revokedAt)));
        assert.equal(
          (await adminFirestore.doc(`datasets/${fenceDatasetId}/devices/device-400`).get()).data()
            .revokedAt,
          222
        );
        assert.equal(
          (await adminFirestore.doc(`datasets/${fenceDatasetId}/dataset_events/reset-stale`).get())
            .exists,
          false
        );
        assert.equal(
          (
            await adminFirestore
              .doc(`datasets/${fenceDatasetId}/dataset_events/reset-replacement`)
              .get()
          ).exists,
          true
        );
      }
    );
    console.log(`Mutation ownership: stale reset publication ${blockedCommit} fenced.`);
  }

  await Promise.all([
    adminAuth.deleteUser(server.user.uid),
    adminAuth.deleteUser(operator.user.uid),
  ]);
  console.log('Remote sync Firebase mutation-lock concurrency contract passed.');
} finally {
  await vite.close();
  for (const app of appsToDelete) {
    try {
      await terminate(getFirestore(app));
    } catch {
      // The app may not have completed Firestore initialization.
    }
    await deleteApp(app).catch(() => undefined);
  }
  await deleteAdminApp(adminApp);
}

async function createAuthenticatedClient({ label, claims = {} }) {
  const app = initializeApp(firebase, uniqueAppName(label));
  appsToDelete.push(app);
  const auth = getAuth(app);
  const firestore = getFirestore(app);
  connectAuthEmulator(auth, `http://${authHost}:${authPort}`, { disableWarnings: true });
  connectFirestoreEmulator(firestore, firestoreHost, firestorePort);
  const email = `${uniqueAppName(label)}@example.test`;
  const password = 'correct-horse-battery-staple';
  const user = await adminAuth.createUser({ email, password });
  if (Object.keys(claims).length > 0) {
    await adminAuth.setCustomUserClaims(user.uid, claims);
  }
  await signInWithEmailAndPassword(auth, email, password);
  await auth.currentUser.getIdToken(true);
  return { app, auth, firestore, user };
}

async function createOperatorDataset(firestore, ownerUid, datasetId) {
  const createdAt = Date.now();
  const batch = writeBatch(firestore);
  batch.set(doc(firestore, 'datasets', datasetId), {
    datasetId,
    displayName: 'Fresh mutation-lock contract dataset',
    createdAt,
    createdByDeviceId: 'mutation-lock-contract',
    ownerUid,
  });
  batch.set(doc(firestore, 'datasets', datasetId, 'operators', ownerUid), {
    datasetId,
    uid: ownerUid,
    role: 'owner',
    createdAt,
  });
  batch.set(doc(firestore, 'datasets', datasetId, 'metadata', 'cursor'), {
    currentCursor: 0,
  });
  await batch.commit();
}

async function assertPermissionDenied(action) {
  await assert.rejects(action, /permission-denied|PERMISSION_DENIED/u);
}

function deferred() {
  let resolve;
  const promise = new Promise(resolver => {
    resolve = resolver;
  });
  return { promise, resolve };
}

async function withTimeout(promise, label) {
  let timeout;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${label}.`)), 30_000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

function createSnapshotStore() {
  return {
    async stage({ snapshot, event }) {
      return {
        datasetId: snapshot.dataset.datasetId,
        snapshotId: snapshot.snapshotId,
        eventId: event.eventId,
      };
    },
    async complete() {},
    async listPending() {
      return [];
    },
    async get() {
      return undefined;
    },
    async list() {
      return [];
    },
  };
}

function createRestorePublication(datasetId, label, current) {
  const now = Date.now();
  const dataset = {
    datasetId,
    displayName: 'Mutation ownership dataset',
    createdAt: now,
    createdByDeviceId: label,
  };
  const previous = new Map(
    (current.documents ?? []).map(document => [document.documentId, document])
  );
  const restoredDocuments = Array.from({ length: 201 }, (_, index) => {
    const documentId = `scout-${index}`;
    return {
      datasetId,
      documentId,
      documentType: 'scout-profile',
      revision: (previous.get(documentId)?.revision ?? 0) + 1,
      updatedAt: now,
      updatedByDeviceId: label,
      tombstone: false,
      payload: {
        marker: label,
        scout: {
          name: documentId,
          stakes: 0,
          stakesFromPredictions: 0,
          totalPredictions: 0,
          correctPredictions: 0,
          currentStreak: 0,
          longestStreak: 0,
          detailedCommentsCount: 0,
          createdAt: now,
          lastUpdated: now,
        },
        predictions: [],
        achievements: [],
      },
    };
  });
  const changes = restoredDocuments.map((document, index) => ({
    datasetId,
    cursor: (current.cursor ?? 0) + index + 1,
    documentId: document.documentId,
    documentType: document.documentType,
    revision: document.revision,
    changedAt: now,
    operation: 'upsert',
    document,
  }));
  const event = {
    datasetId,
    eventId: `restore-${label}`,
    eventType: 'restore',
    actorDeviceId: label,
    actorDisplayName: label,
    occurredAt: now,
    snapshotId: `snapshot-${label}`,
    snapshotLabel: label,
  };
  const { datasetId: _datasetId, eventType: _eventType, ...sharedEvent } = event;
  return { dataset, restoredDocuments, changes, cursor: changes.at(-1).cursor, event, sharedEvent };
}

function createResetPlan(datasetId, label, current) {
  const devicesToWrite = [...current.devices.values()]
    .filter(device => device.revokedAt === undefined)
    .sort((left, right) => Number(left.deviceId.slice(7)) - Number(right.deviceId.slice(7)))
    .map(device => ({ ...device, revokedAt: label === 'stale' ? 111 : 222 }));
  return {
    credentialsToWrite: [],
    devicesToWrite,
    cleanupAuthorityDeviceIdsToClear: [],
    event: {
      datasetId,
      eventId: `reset-${label}`,
      eventType: 'global-rejoin-reset',
      actorDeviceId: label,
      actorDisplayName: label,
      occurredAt: Date.now(),
      revokedDeviceCount: 401,
      revokedJoinCredentialCount: 0,
      replacementJoinCredentialId: 'replacement',
    },
    result: label,
  };
}

async function assertPublishedLabel(datasetId, label) {
  const documents = await adminFirestore.collection(`datasets/${datasetId}/documents`).get();
  assert.equal(documents.size, 201);
  assert.ok(documents.docs.every(document => document.data().payload.marker === label));
  assert.equal(
    (await adminFirestore.doc(`datasets/${datasetId}/dataset_events/restore-stale`).get()).exists,
    false
  );
  assert.equal(
    (await adminFirestore.doc(`datasets/${datasetId}/dataset_events/restore-${label}`).get())
      .exists,
    true
  );
}

async function assertStaleWriterFenced(Ownership, blockedCommit, datasetId, execute, verify) {
  const original = Ownership.prototype.commit;
  const entered = deferred();
  const release = deferred();
  let oldOwner;
  let calls = 0;
  Ownership.prototype.commit = async function (...args) {
    oldOwner ??= this;
    if (this === oldOwner && ++calls === blockedCommit) {
      entered.resolve();
      await release.promise;
    }
    return original.apply(this, args);
  };
  const stale = execute('stale').then(
    () => null,
    error => error
  );
  try {
    await withTimeout(entered.promise, 'stale publication pause');
    const reference = adminFirestore.doc(`datasets/${datasetId}/metadata/mutation_lock`);
    await reference.update({ leaseExpiresAt: Date.now() - 1 });
    await execute('replacement');
    release.resolve();
    assert.match((await stale)?.message ?? '', /mutation ownership was lost/u);
    await verify();
    assert.equal(
      (await reference.get()).exists,
      false,
      'old-owner failure cleanup cannot resurrect the replacement lock'
    );
  } finally {
    release.resolve();
    await stale;
    Ownership.prototype.commit = original;
  }
}

function uniqueAppName(label) {
  return `remote-sync-lock-${label}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
