import assert from 'node:assert/strict';
import { matchScoutingPayload } from './remote-sync-document-fixtures.mjs';
import { createHash } from 'node:crypto';
import {
  initializeApp as initializeAdminApp,
  deleteApp as deleteAdminApp,
} from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import { deleteApp, getApp, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  signInAnonymously,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  Bytes,
  collection, getDocsFromServer,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getFirestore,
  GeoPoint,
  runTransaction,
  setDoc,
  Timestamp,
  terminate,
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
  appId: `maneuver-${projectId}-rules-contract`,
};
const emulatorConfig = {
  firebase,
  firestoreEmulator: { host: firestoreHost, port: firestorePort },
  authEmulator: { host: authHost, port: authPort },
};
const appsToDelete = [];

process.env.FIRESTORE_EMULATOR_HOST = `${firestoreHost}:${firestorePort}`;
process.env.FIREBASE_AUTH_EMULATOR_HOST = `${authHost}:${authPort}`;

const vite = await createServer({
  appType: 'custom',
  configFile: false,
  logLevel: 'error',
  root: process.cwd(),
  resolve: { alias: { '@': process.cwd().replaceAll('\\', '/') + '/src' } },
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true },
});

try {
  const { createFirebaseScoutRemoteSyncClient, createFirebaseServerLocalRecoveryClient } =
    await vite.ssrLoadModule('/src/core/sync/firebase/firebaseRemoteSyncAdapter.ts');
  const { createFirebaseUtilitiesBackend } = await vite.ssrLoadModule(
    '/src/core/sync/firebase/firebaseUtilitiesBackend.ts'
  );

  const operatorAppName = uniqueAppName('operator');
  const operatorBackend = createFirebaseUtilitiesBackend({
    ...emulatorConfig,
    appName: operatorAppName,
  });
  const operatorClient = operatorBackend.operator;
  const operatorApp = getApp(operatorAppName);
  appsToDelete.push(operatorApp);
  const operatorEmail = `operator-${Date.now()}@example.test`;
  const operatorPassword = 'correct-horse-battery-staple';
  const operatorSession = await operatorBackend.createEmulatorOperator(
    operatorEmail,
    operatorPassword
  );
  const operatorToken = await getAuth(operatorApp).currentUser.getIdTokenResult();
  assert.equal(operatorToken.signInProvider, 'password');
  assert.equal(operatorBackend.getCurrentSession()?.uid, operatorSession.uid);

  const dataset = await operatorClient.createDataset({
    displayName: 'Rules conformance dataset',
    operatorDeviceId: 'operator-console',
  });
  const crossDataset = await operatorClient.createDataset({
    displayName: 'Cross-dataset isolation target',
    operatorDeviceId: 'operator-console',
  });
  const adminApp = initializeAdminApp({ projectId }, uniqueAppName('admin'));
  const adminFirestore = getAdminFirestore(adminApp);
  const adminAuth = getAdminAuth(adminApp);
  // Owner actions use the operator session alone. Delegation follows the joined device.
  {
    const datasetId = crossDataset.datasetId;
    const access = operatorBackend.ownerAccess;
    const { createBrowserUtilitiesOperatorService } = await vite.ssrLoadModule(
      '/src/utilities/browserUtilitiesOperatorService.ts'
    );
    const service = createBrowserUtilitiesOperatorService(operatorBackend, 'operator-console');
    await service.openDataset({ datasetId });
    assert.equal(service.getCleanupAuthorityState().state, 'ready');
    assert.deepEqual(await service.listRejoinBatches({ datasetId }), []);
    const invite = await operatorClient.createJoinCredential({
      datasetId,
      operatorDeviceId: 'operator-console',
    });
    const scout = createScoutClient(createFirebaseScoutRemoteSyncClient, 'delegated');
    const deviceId = 'delegated-device';
    await scout.client.joinDataset({
      ...admissionCredentialFor(crossDataset, invite),
      deviceId,
      deviceDisplayName: 'Delegate',
    });
    const grant = doc(scout.firestore, 'datasets', datasetId, 'public_cleanup_devices', deviceId);
    await assertPermissionDenied(() => setDoc(grant, { deviceId, ownerManaged: true }));
    const list = () => scout.client.listRejoinRecoveryBatches({ datasetId, deviceId });
    await assert.rejects(list);
    await service.setDeviceAccess({
      datasetId,
      deviceId,
      enabled: true,
      expiresAt: Date.now() + 3600000,
    });
    assert.ok((await service.openDataset({ datasetId })).joinedDevices[0].management.expiresAt);
    // Anchor expiry to the emulator clock, which can lag the Node test process.
    const grantRef = adminFirestore.doc(grant.path);
    const granted = await grantRef.get();
    const expiredAt = granted.updateTime.toMillis() - 1000;
    const expired = await grantRef.update({ expiresAt: expiredAt });
    assert.ok(expired.writeTime.toMillis() > expiredAt);
    assert.equal((await grantRef.get()).get('expiresAt'), expiredAt);
    await assertPermissionDenied(() =>
      getDocsFromServer(collection(scout.firestore, 'datasets', datasetId, 'rejoin_recovery_batches'))
    );
    assert.equal((await access.list(datasetId)).has(deviceId), false);
    await access.set(datasetId, deviceId, true, Date.now() + 3600000);
    await assertPermissionDenied(() => deleteDoc(grant));
    await scout.client.deprovisionCleanupAuthority({ datasetId, deviceId });
    await assert.rejects(list);
    await access.set(datasetId, deviceId, true);
    assert.ok((await access.list(datasetId)).has(deviceId));
    await list();
    const documentType = 'match-scouting-entry';
    await scout.client.pushDocuments({
      datasetId,
      deviceId,
      documents: ['first', 'second'].map(documentId => ({
        documentType,
        documentId,
        scopeKey: '2026test',
        tombstone: false,
        payload: matchScoutingPayload(documentId, { eventKey: '2026test', comments: 'delegation' }),
      })),
    });
    await scout.client.cleanupCanonicalDocuments({
      datasetId,
      deviceId,
      targets: [{ documentType, documentId: 'first' }],
    });
    assert.deepEqual((await service.listCleanupRecords(datasetId)).map(row=>row.documentId), ['second']);
    await access.set(datasetId, deviceId, false);
    await assertPermissionDenied(() => deleteDoc(grant));
    await assertPermissionDenied(() =>
      getDocsFromServer(collection(scout.firestore, 'datasets', datasetId, 'rejoin_recovery_batches'))
    );
    await assert.rejects(list);
    await assertPermissionDenied(() => setDoc(grant, { deviceId, ownerManaged: true }));
    await service.cleanupCanonicalDocuments({
      datasetId,
      reason: 'Owner cleanup',
      targets: [{ documentType, documentId: 'second' }],
    });
    assert.deepEqual(await service.listCleanupRecords(datasetId), []);
    await service.revokeJoinedDevice({ datasetId, deviceId });
    await scout.client.deprovisionCleanupAuthority({ datasetId, deviceId });
    await service.clearSensitiveState();
    assert.equal(service.getCleanupAuthorityState().state, 'unprovisioned');
    await assert.rejects(() => access.set(datasetId, deviceId, true));
  }
  const validCredential = await operatorClient.createJoinCredential({
    ownerInvite: { recommendedEventKeys: ['2026miket'] },
    datasetId: dataset.datasetId,
    operatorDeviceId: 'operator-console',
  });

  const storedCredential = (
    await adminFirestore
      .doc(`datasets/${dataset.datasetId}/credentials/${validCredential.credentialId}`)
      .get()
  ).data();
  assert.equal(storedCredential?.secret, undefined, 'credential records must stay hash-only');
  const invitePath = ['datasets', dataset.datasetId, 'owner_invites', 'current'];
  const invite = await operatorBackend.getOwnerInvite(dataset.datasetId);
  assert.ok(invite?.credential.secret === validCredential.secret);
  assert.deepEqual(invite.recommendedEventKeys, ['2026miket']);
  assert.match(storedCredential?.secretHash, /^[a-f0-9]{64}$/u);
  const operatorCredentialReference = doc(
    getFirestore(operatorApp),
    'datasets',
    dataset.datasetId,
    'credentials',
    validCredential.credentialId
  );
  await assertPermissionDenied(() =>
    setDoc(operatorCredentialReference, {
      ...storedCredential,
      secretHash: '0'.repeat(64),
    })
  );

  const unauthenticated = createRawClient(uniqueAppName('unauthenticated'));
  await assertPermissionDenied(() => getDoc(doc(unauthenticated.firestore, ...invitePath)));
  await assertPermissionDenied(() =>
    getDoc(doc(unauthenticated.firestore, 'datasets', dataset.datasetId))
  );

  const invalidScout = createScoutClient(createFirebaseScoutRemoteSyncClient, 'invalid-secret');
  await assertCredentialRejected(() =>
    invalidScout.client.joinDataset({
      ...admissionCredentialFor(
        dataset,
        validCredential,
        'not-the-real-secret-which-is-long-enough'
      ),
      deviceId: 'invalid-secret-device',
      deviceDisplayName: 'Invalid secret device',
    })
  );

  const expiredCredential = await operatorClient.createJoinCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId: 'operator-console',
    expiresAt: Date.now() - 1_000,
  });
  const expiredScout = createScoutClient(createFirebaseScoutRemoteSyncClient, 'expired');
  await assertCredentialRejected(() =>
    expiredScout.client.joinDataset({
      ...admissionCredentialFor(dataset, expiredCredential),
      deviceId: 'expired-device',
      deviceDisplayName: 'Expired credential device',
    })
  );
  assert.equal(
    (await adminFirestore.doc(`datasets/${dataset.datasetId}/metadata/mutation_lock`).get()).exists,
    false,
    'ordinary admission precondition must start without a dataset mutation lock'
  );

  const cleanupScout = createScoutClient(createFirebaseScoutRemoteSyncClient, 'cleanup-member');
  await signInAnonymously(cleanupScout.auth);
  const proofProbeAt = Date.now();
  const proofProbeReference = doc(
    cleanupScout.firestore,
    'datasets',
    dataset.datasetId,
    'join_proofs',
    cleanupScout.auth.currentUser.uid
  );
  try {
    await setDoc(proofProbeReference, {
      datasetId: dataset.datasetId,
      uid: cleanupScout.auth.currentUser.uid,
      deviceId: 'join-proof-probe',
      credentialId: validCredential.credentialId,
      credentialSecret: validCredential.secret,
      createdAt: proofProbeAt,
      expiresAt: Timestamp.fromMillis(proofProbeAt + 300_000),
    });
  } catch (error) {
    throw new Error(`Valid standalone join proof was denied: ${String(error)}`);
  }
  await deleteDoc(proofProbeReference);
  const boundedFutureProofAt = Date.now() + 30_000;
  await setDoc(proofProbeReference, {
    datasetId: dataset.datasetId,
    uid: cleanupScout.auth.currentUser.uid,
    deviceId: 'bounded-future-proof-device',
    credentialId: validCredential.credentialId,
    credentialSecret: validCredential.secret,
    createdAt: boundedFutureProofAt,
    expiresAt: Timestamp.fromMillis(boundedFutureProofAt + 300_000),
  });
  await deleteDoc(proofProbeReference);
  const excessiveFutureProofAt = Date.now() + 90_000;
  await assertPermissionDenied(() =>
    setDoc(proofProbeReference, {
      datasetId: dataset.datasetId,
      uid: cleanupScout.auth.currentUser.uid,
      deviceId: 'excessive-future-proof-device',
      credentialId: validCredential.credentialId,
      credentialSecret: validCredential.secret,
      createdAt: excessiveFutureProofAt,
      expiresAt: Timestamp.fromMillis(excessiveFutureProofAt + 300_000),
    })
  );
  const cleanupIdentity = await cleanupScout.client.joinDataset({
    ...admissionCredentialFor(dataset, validCredential),
    deviceId: 'cleanup-member-device',
    deviceDisplayName: 'Cleanup-capable member',
  });
  const cleanupScoutUid = cleanupScout.auth.currentUser.uid;
  assert.notEqual(cleanupScoutUid, operatorSession.uid);
  assert.equal(
    (await cleanupScout.auth.currentUser.getIdTokenResult()).signInProvider,
    'anonymous',
    'scout membership must use an anonymous Firebase Auth identity'
  );
  assert.equal(
    operatorBackend.getCurrentSession()?.uid,
    operatorSession.uid,
    'the named scout Auth app must not replace the operator session'
  );
  assert.equal('admissionSession' in cleanupIdentity, false);
  assert.equal(
    (await adminFirestore.doc(`datasets/${dataset.datasetId}/join_proofs/${cleanupScoutUid}`).get())
      .exists,
    false,
    'successful admission must delete its plaintext proof'
  );

  await cleanupScout.client.pushDocuments({
    datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId,
    documents: [
      {
        documentId: 'rules-contract-entry',
        documentType: 'match-scouting-entry',
        scopeKey: '2026test',
        tombstone: false,
        payload: matchScoutingPayload('rules-contract-entry', { eventKey: '2026test', comments: 'member write' }),
      },
    ],
  });
  const pulled = await cleanupScout.client.pullChanges({
    datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId,
    afterCursor: 0,
  });
  assert.equal(pulled.changes.length, 1, 'joined members must be able to sync');
  assert.equal(
    'lastChangeCursor' in pulled.changes[0].document,
    false,
    'provider-local publication metadata must not cross the adapter boundary'
  );
  await cleanupScout.client.pushDocuments({
    datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId,
    documents: [
      {
        documentId: 'rules-contract-entry',
        documentType: 'match-scouting-entry',
        scopeKey: '2026test',
        tombstone: false,
        payload: matchScoutingPayload('rules-contract-entry', { eventKey: '2026test', comments: 'member update', timestamp: 50 }),
      },
    ],
  });
  const updatedPull = await cleanupScout.client.pullChanges({
    datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId,
    afterCursor: pulled.nextCursor,
  });
  assert.equal(
    updatedPull.changes[0]?.document.payload.comments,
    'member write',
    'a stale/no-op candidate must echo the authoritative payload'
  );
  assert.equal(
    updatedPull.changes[0]?.document.revision,
    2,
    'an authoritative echo must still publish a monotonic canonical revision'
  );
  const cursorReference = doc(
    cleanupScout.firestore,
    'datasets',
    dataset.datasetId,
    'metadata',
    'cursor'
  );
  await assertPermissionDenied(() => setDoc(cursorReference, { currentCursor: 2 }));
  const canonicalReference = doc(
    cleanupScout.firestore,
    'datasets',
    dataset.datasetId,
    'documents',
    'match-scouting-entry_rules-contract-entry'
  );
  const canonicalDocument = (await getDoc(canonicalReference)).data();
  await assertPermissionDenied(() => publishRawCanonicalRevision({
    firestore: cleanupScout.firestore, datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId, documentReference: canonicalReference,
    revisionDelta: 1, comment: 'a review marker needs a real paired entry transition',
    authoritativeReplacement: { kind: 'rejoin-review', sourceId: 'missing-batch', entryId: 'missing-entry' },
  }));
  await assertPermissionDenied(() =>
    publishRawCanonicalRevision({
      firestore: cleanupScout.firestore,
      datasetId: dataset.datasetId,
      deviceId: cleanupIdentity.deviceId,
      documentReference: canonicalReference,
      revisionDelta: 1,
      comment: 'ordinary members cannot force authoritative restore rollback',
      authoritativeReplacement: { kind: 'restore', sourceId: 'forged-restore-event' },
    })
  );
  await assertPermissionDenied(() =>
    publishRawCanonicalRevision({
      firestore: cleanupScout.firestore,
      datasetId: dataset.datasetId,
      deviceId: cleanupIdentity.deviceId,
      documentReference: canonicalReference,
      revisionDelta: 2,
      comment: 'must not skip a Canonical revision',
    })
  );
  await assertPermissionDenied(() =>
    publishRawCanonicalRevision({
      firestore: cleanupScout.firestore,
      datasetId: dataset.datasetId,
      deviceId: cleanupIdentity.deviceId,
      documentReference: canonicalReference,
      revisionDelta: -1,
      comment: 'must not roll back a Canonical revision',
    })
  );
  await assertPermissionDenied(() =>
    setDoc(canonicalReference, {
      ...canonicalDocument,
      revision: canonicalDocument.revision + 1,
      updatedAt: Date.now(),
      payload: { ...canonicalDocument.payload, comments: 'standalone Canonical tamper' },
      lastChangeCursor: canonicalDocument.lastChangeCursor + 1,
    })
  );
  for (const invalidPayload of [{}, { ...canonicalDocument.payload, matchNumber: 'not a number' },
    { ...canonicalDocument.payload, gameData: null }]) {
    await assertPermissionDenied(() => publishRawCanonicalRevision({
      firestore: cleanupScout.firestore, datasetId: dataset.datasetId,
      deviceId: cleanupIdentity.deviceId, documentReference: canonicalReference,
      revisionDelta: 1, payloadOverride: invalidPayload,
    }));
  }
  await assertPermissionDenied(() =>
    setDoc(doc(cleanupScout.firestore, 'datasets', dataset.datasetId, 'document_changes', '2'), {
      datasetId: dataset.datasetId,
      cursor: 2,
      documentId: canonicalDocument.documentId,
      documentType: canonicalDocument.documentType,
      revision: canonicalDocument.revision,
      changedAt: canonicalDocument.updatedAt,
      operation: 'upsert',
      document: canonicalDocument,
    })
  );
  await assertPermissionDenied(() => deleteDoc(canonicalReference));
  await assertPermissionDenied(() =>
    getDoc(doc(cleanupScout.firestore, 'datasets', crossDataset.datasetId))
  );
  await assertPermissionDenied(() =>
    getDoc(
      doc(
        cleanupScout.firestore,
        'datasets',
        dataset.datasetId,
        'credentials',
        validCredential.credentialId
      )
    )
  );
  await assertPermissionDenied(() =>
    setDoc(doc(cleanupScout.firestore, 'datasets', dataset.datasetId, 'credentials', 'forged'), {
      datasetId: dataset.datasetId,
      credentialId: 'forged',
      credentialKind: 'join',
      secretHash: '0'.repeat(64),
      createdAt: Date.now(),
      createdByUid: cleanupScoutUid,
    })
  );

  const ordinaryScout = createScoutClient(createFirebaseScoutRemoteSyncClient, 'ordinary-member');
  const ordinaryIdentity = await ordinaryScout.client.joinDataset({
    ...admissionCredentialFor(dataset, validCredential),
    deviceId: 'ordinary-member-device',
    deviceDisplayName: 'Ordinary member',
  });
  const { testScoutProfileClaims } = await vite.ssrLoadModule(
    '/scripts/contracts/remote-sync/scoutProfileClaims.test.ts'
  );
  await testScoutProfileClaims({
    first: { client: cleanupScout.client, deviceId: cleanupIdentity.deviceId },
    second: { client: ordinaryScout.client, deviceId: ordinaryIdentity.deviceId },
    datasetId: dataset.datasetId,
    backend: 'Firebase',
    // Rules cannot loop over predictions, so this direct write is accepted.
    corruptProfile: async (documentId, deviceId) => {
      const { firestore } = deviceId === cleanupIdentity.deviceId ? cleanupScout : ordinaryScout;
      const documentReference = doc(
        firestore, 'datasets', dataset.datasetId, 'documents', `scout-profile_${documentId}`
      );
      const { payload } = (await getDoc(documentReference)).data();
      await publishRawCanonicalRevision({
        firestore, datasetId: dataset.datasetId, deviceId, documentReference, revisionDelta: 1,
        payloadOverride: { ...payload, predictions: [null] },
      });
    },
  });
  const ordinaryCursorReference = doc(
    ordinaryScout.firestore,
    'datasets',
    dataset.datasetId,
    'metadata',
    'cursor'
  );
  const ordinaryCanonicalReference = doc(
    ordinaryScout.firestore,
    'datasets',
    dataset.datasetId,
    'documents',
    'match-scouting-entry_rules-contract-entry'
  );
  await assert.rejects(
    () =>
      ordinaryScout.client.pushDocuments({
        datasetId: dataset.datasetId,
        deviceId: ordinaryIdentity.deviceId,
        documents: [
          {
            documentId: 'ordinary-member-forbidden-tombstone',
            documentType: 'match-scouting-entry',
            tombstone: true,
            payload: null,
          },
        ],
      }),
    /Destructive shared deletion requires Cleanup authority/
  );
  await assertPermissionDenied(() =>
    runTransaction(ordinaryScout.firestore, async transaction => {
      const [cursorSnapshot, currentDocumentSnapshot] = await Promise.all([
        transaction.get(ordinaryCursorReference),
        transaction.get(ordinaryCanonicalReference),
      ]);
      const currentDocument = currentDocumentSnapshot.data();
      const nextCursor = cursorSnapshot.data().currentCursor + 1;
      const changedAt = Date.now();
      const tombstone = {
        ...currentDocument,
        revision: currentDocument.revision + 1,
        updatedAt: changedAt,
        updatedByDeviceId: ordinaryIdentity.deviceId,
        tombstone: true,
        lastChangeCursor: nextCursor,
      };
      transaction.set(ordinaryCanonicalReference, tombstone);
      transaction.set(
        doc(
          ordinaryScout.firestore,
          'datasets',
          dataset.datasetId,
          'document_changes',
          String(nextCursor)
        ),
        {
          datasetId: dataset.datasetId,
          cursor: nextCursor,
          documentId: tombstone.documentId,
          documentType: tombstone.documentType,
          revision: tombstone.revision,
          changedAt,
          operation: 'tombstone',
          document: tombstone,
        }
      );
      transaction.set(ordinaryCursorReference, { currentCursor: nextCursor });
    })
  );
  await assertPermissionDenied(() =>
    runTransaction(ordinaryScout.firestore, async transaction => {
      const [cursorSnapshot, currentDocumentSnapshot] = await Promise.all([
        transaction.get(ordinaryCursorReference),
        transaction.get(ordinaryCanonicalReference),
      ]);
      const currentDocument = currentDocumentSnapshot.data();
      const nextCursor = cursorSnapshot.data().currentCursor + 1;
      const changedAt = Date.now() + 10 * 60_000;
      const futureDatedDocument = {
        ...currentDocument,
        revision: currentDocument.revision + 1,
        updatedAt: changedAt,
        updatedByDeviceId: ordinaryIdentity.deviceId,
        tombstone: false,
        payload: { ...currentDocument.payload, comments: 'future-dated tamper' },
        lastChangeCursor: nextCursor,
      };
      transaction.set(ordinaryCanonicalReference, futureDatedDocument);
      transaction.set(
        doc(
          ordinaryScout.firestore,
          'datasets',
          dataset.datasetId,
          'document_changes',
          String(nextCursor)
        ),
        {
          datasetId: dataset.datasetId,
          cursor: nextCursor,
          documentId: futureDatedDocument.documentId,
          documentType: futureDatedDocument.documentType,
          revision: futureDatedDocument.revision,
          changedAt,
          operation: 'upsert',
          document: futureDatedDocument,
        }
      );
      transaction.set(ordinaryCursorReference, { currentCursor: nextCursor });
    })
  );
  await assertPermissionDenied(() =>
    setDoc(
      doc(
        ordinaryScout.firestore,
        'datasets',
        dataset.datasetId,
        'public_cleanup_devices',
        ordinaryIdentity.deviceId
      ),
      { deviceId: ordinaryIdentity.deviceId }
    )
  );
  const operatorFirestore = getFirestore(operatorApp);
  await assertPermissionDenied(() =>
    deleteDoc(doc(operatorFirestore, 'datasets', dataset.datasetId))
  );
  const operatorProofAt = Date.now();
  await assertPermissionDenied(() =>
    setDoc(
      doc(operatorFirestore, 'datasets', dataset.datasetId, 'join_proofs', operatorSession.uid),
      {
        datasetId: dataset.datasetId,
        uid: operatorSession.uid,
        deviceId: 'operator-must-not-become-scout',
        credentialId: validCredential.credentialId,
        credentialSecret: validCredential.secret,
        createdAt: operatorProofAt,
        expiresAt: Timestamp.fromMillis(operatorProofAt + 300_000),
      }
    )
  );
  const ordinaryDeviceReference = doc(
    operatorFirestore,
    'datasets',
    dataset.datasetId,
    'devices',
    ordinaryIdentity.deviceId
  );
  const ordinaryDeviceBeforeRevocation = (await getDoc(ordinaryDeviceReference)).data();
  await assertPermissionDenied(() =>
    setDoc(ordinaryDeviceReference, {
      ...ordinaryDeviceBeforeRevocation,
      revokedAt: Date.now(),
    })
  );
  const cleanupCredential = await operatorClient.createCleanupCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId: 'operator-console',
  });
  const storedCleanupCredential = (
    await adminFirestore
      .doc(`datasets/${dataset.datasetId}/cleanup_credentials/${cleanupCredential.credentialId}`)
      .get()
  ).data();
  assert.equal(storedCleanupCredential?.secret, undefined, 'cleanup secrets must never be stored');
  assert.match(storedCleanupCredential?.secretHash, /^[a-f0-9]{64}$/u);

  const expiredCleanupCredential = await operatorClient.createCleanupCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId: 'operator-console',
    expiresAt: Date.now() - 1_000,
  });
  await assertPermissionDenied(() =>
    cleanupScout.client.provisionCleanupAuthority({
      datasetId: dataset.datasetId,
      deviceId: cleanupIdentity.deviceId,
      credentialId: expiredCleanupCredential.credentialId,
      credentialSecret: expiredCleanupCredential.secret,
      credentialExpiresAt: expiredCleanupCredential.expiresAt,
    })
  );
  const revokedCleanupCredential = await operatorClient.createCleanupCredential({
    datasetId: dataset.datasetId,
    operatorDeviceId: 'operator-console',
  });
  const revokedCleanupReference = doc(
    operatorFirestore,
    'datasets',
    dataset.datasetId,
    'cleanup_credentials',
    revokedCleanupCredential.credentialId
  );
  const revokedCleanupRecord = (await getDoc(revokedCleanupReference)).data();
  await setDoc(revokedCleanupReference, {
    ...revokedCleanupRecord,
    revokedAt: Date.now(),
  });
  await assertPermissionDenied(() =>
    cleanupScout.client.provisionCleanupAuthority({
      datasetId: dataset.datasetId,
      deviceId: cleanupIdentity.deviceId,
      credentialId: revokedCleanupCredential.credentialId,
      credentialSecret: revokedCleanupCredential.secret,
    })
  );
  await assertPermissionDenied(() =>
    cleanupScout.client.provisionCleanupAuthority({
      datasetId: dataset.datasetId,
      deviceId: cleanupIdentity.deviceId,
      credentialId: cleanupCredential.credentialId,
      credentialSecret: 'not-the-cleanup-secret-but-long-enough',
    })
  );
  await cleanupScout.client.provisionCleanupAuthority({
    datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId,
    credentialId: cleanupCredential.credentialId,
    credentialSecret: cleanupCredential.secret,
  });
  await assertPermissionDenied(() =>
    runTransaction(cleanupScout.firestore, async transaction => {
      const [cursorSnapshot, currentDocumentSnapshot] = await Promise.all([
        transaction.get(cursorReference),
        transaction.get(canonicalReference),
      ]);
      const currentDocument = currentDocumentSnapshot.data();
      const nextCursor = cursorSnapshot.data().currentCursor + 1;
      const changedAt = Date.now();
      const unauditedTombstone = {
        ...currentDocument,
        revision: currentDocument.revision + 1,
        updatedAt: changedAt,
        updatedByDeviceId: cleanupIdentity.deviceId,
        tombstone: true,
        lastChangeCursor: nextCursor,
      };
      transaction.set(canonicalReference, unauditedTombstone);
      transaction.set(
        doc(
          cleanupScout.firestore,
          'datasets',
          dataset.datasetId,
          'document_changes',
          String(nextCursor)
        ),
        {
          datasetId: dataset.datasetId,
          cursor: nextCursor,
          documentId: unauditedTombstone.documentId,
          documentType: unauditedTombstone.documentType,
          revision: unauditedTombstone.revision,
          changedAt,
          operation: 'tombstone',
          document: unauditedTombstone,
        }
      );
      transaction.set(cursorReference, { currentCursor: nextCursor });
    })
  );
  await assertPermissionDenied(() =>
    runTransaction(cleanupScout.firestore, async transaction => {
      const [cursorSnapshot, currentDocumentSnapshot] = await Promise.all([
        transaction.get(cursorReference),
        transaction.get(canonicalReference),
      ]);
      const currentDocument = currentDocumentSnapshot.data();
      const nextCursor = cursorSnapshot.data().currentCursor + 1;
      const changedAt = Date.now();
      const cleanupEventId = 'mismatched-cleanup-event-target';
      const mismatchedTombstone = {
        ...currentDocument,
        revision: currentDocument.revision + 1,
        updatedAt: changedAt,
        updatedByDeviceId: cleanupIdentity.deviceId,
        tombstone: true,
        lastChangeCursor: nextCursor,
      };
      const mismatchedEvent = {
        datasetId: dataset.datasetId,
        eventId: cleanupEventId,
        eventType: 'cleanup',
        actorDeviceId: cleanupIdentity.deviceId,
        actorDisplayName: cleanupIdentity.displayName,
        occurredAt: changedAt,
        targets: [
          {
            documentType: mismatchedTombstone.documentType,
            documentId: 'different-cleanup-target',
          },
        ],
      };
      transaction.set(canonicalReference, mismatchedTombstone);
      transaction.set(
        doc(
          cleanupScout.firestore,
          'datasets',
          dataset.datasetId,
          'document_changes',
          String(nextCursor)
        ),
        {
          datasetId: dataset.datasetId,
          cursor: nextCursor,
          documentId: mismatchedTombstone.documentId,
          documentType: mismatchedTombstone.documentType,
          revision: mismatchedTombstone.revision,
          changedAt,
          operation: 'tombstone',
          cleanupEventId,
          document: mismatchedTombstone,
        }
      );
      transaction.set(cursorReference, { currentCursor: nextCursor });
      transaction.set(
        doc(
          cleanupScout.firestore,
          'datasets',
          dataset.datasetId,
          'dataset_events',
          cleanupEventId
        ),
        mismatchedEvent
      );
      transaction.set(
        doc(
          cleanupScout.firestore,
          'datasets',
          dataset.datasetId,
          'shared_cleanup_events',
          cleanupEventId
        ),
        mismatchedEvent
      );
    })
  );
  const exactFiveCleanupTargets = Array.from({ length: 5 }, (_, index) => ({
    documentType: 'match-scouting-entry',
    documentId: `exact-five-cleanup-${index}`,
  }));
  const exactFivePush = await cleanupScout.client.pushDocuments({
    datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId,
    documents: exactFiveCleanupTargets.map((target, index) => ({
      ...target,
      scopeKey: '2026test',
      tombstone: false,
      payload: matchScoutingPayload(target.documentId, { eventKey: '2026test', comments: `exact-five cleanup candidate ${index}` }),
    })),
  });
  const exactFiveCleanup = await cleanupScout.client.cleanupCanonicalDocuments({
    datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId,
    targets: exactFiveCleanupTargets,
  });
  assert.equal(
    exactFiveCleanup.cleanedDocuments.length,
    5,
    'Cleanup authority must be able to publish the maximum five-document operation'
  );
  assert.equal(exactFiveCleanup.event.targets.length, 5);
  assert.ok(exactFiveCleanup.cleanedDocuments.every(document => document.tombstone));
  const exactFiveCleanupChanges = await cleanupScout.client.pullChanges({
    datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId,
    afterCursor: exactFivePush.cursor,
  });
  assert.equal(exactFiveCleanupChanges.changes.length, 5);
  assert.ok(
    exactFiveCleanupChanges.changes.every(
      change => change.cleanupEventId === exactFiveCleanup.event.eventId
    ),
    'every Cleanup tombstone change must durably reference its paired audit event'
  );
  const restoreLockReference = adminFirestore.doc(
    `datasets/${dataset.datasetId}/metadata/mutation_lock`
  );
  await restoreLockReference.set({
    kind: 'restore',
    operationId: 'rules-contract-active-restore',
    status: 'active',
    acquiredAt: Date.now(),
  });
  try {
    await assert.rejects(
      () =>
        ordinaryScout.client.pushDocuments({
          datasetId: dataset.datasetId,
          deviceId: ordinaryIdentity.deviceId,
          documents: [
            {
              documentId: 'blocked-by-restore-lock',
              documentType: 'match-scouting-entry',
              scopeKey: '2026test',
              tombstone: false,
              payload: matchScoutingPayload('blocked-by-restore-lock', { eventKey: '2026test', comments: 'must not publish during restore' }),
            },
          ],
        }),
      /recovery action running/u
    );
    await assertPermissionDenied(() =>
      runTransaction(ordinaryScout.firestore, async transaction => {
        const [cursorSnapshot, currentDocumentSnapshot] = await Promise.all([
          transaction.get(ordinaryCursorReference),
          transaction.get(ordinaryCanonicalReference),
        ]);
        const currentDocument = currentDocumentSnapshot.data();
        const nextCursor = cursorSnapshot.data().currentCursor + 1;
        const changedAt = Date.now();
        const blockedDocument = {
          ...currentDocument,
          revision: currentDocument.revision + 1,
          updatedAt: changedAt,
          updatedByDeviceId: ordinaryIdentity.deviceId,
          tombstone: false,
          payload: { ...currentDocument.payload, comments: 'raw mutation must not bypass restore lock' },
          lastChangeCursor: nextCursor,
        };
        transaction.set(ordinaryCanonicalReference, blockedDocument);
        transaction.set(
          doc(
            ordinaryScout.firestore,
            'datasets',
            dataset.datasetId,
            'document_changes',
            String(nextCursor)
          ),
          {
            datasetId: dataset.datasetId,
            cursor: nextCursor,
            documentId: blockedDocument.documentId,
            documentType: blockedDocument.documentType,
            revision: blockedDocument.revision,
            changedAt,
            operation: 'upsert',
            document: blockedDocument,
          }
        );
        transaction.set(ordinaryCursorReference, { currentCursor: nextCursor });
      })
    );
    await assertPermissionDenied(() =>
      setDoc(
        doc(
          operatorFirestore,
          'datasets',
          dataset.datasetId,
          'credentials',
          'blocked-by-restore-lock'
        ),
        {
          ...storedCredential,
          credentialId: 'blocked-by-restore-lock',
          createdAt: Date.now(),
        }
      )
    );
    await assert.rejects(
      () =>
        cleanupScout.client.cleanupCanonicalDocuments({
          datasetId: dataset.datasetId,
          deviceId: cleanupIdentity.deviceId,
          targets: [
            {
              documentType: 'match-scouting-entry',
              documentId: 'rules-contract-entry',
            },
          ],
        }),
      /recovery action running/u
    );
  } finally {
    await restoreLockReference.delete();
  }
  assert.equal(
    (await getDoc(canonicalReference)).data().tombstone,
    false,
    'an active restore lock must leave canonical data unchanged'
  );
  await assertPermissionDenied(() =>
    setDoc(
      doc(
        cleanupScout.firestore,
        'datasets',
        dataset.datasetId,
        'shared_device_revocation_events',
        'unpaired-cleanup-attribution'
      ),
      {
        datasetId: dataset.datasetId,
        eventId: 'unpaired-cleanup-attribution',
        eventType: 'device-revocation',
        actorDeviceId: cleanupIdentity.deviceId,
        actorDisplayName: cleanupIdentity.displayName,
        occurredAt: Date.now(),
        targetDeviceId: ordinaryIdentity.deviceId,
        targetDeviceDisplayName: ordinaryIdentity.displayName,
      }
    )
  );
  await assert.rejects(
    cleanupScout.client.cleanupCanonicalDocuments({
      datasetId: dataset.datasetId,
      deviceId: cleanupIdentity.deviceId,
      targets: Array.from({ length: 6 }, (_, index) => ({
        documentType: 'match-scouting-entry',
        documentId: `over-limit-${index}`,
      })),
    }),
    /limited to 5 per operation/u
  );
  await assertPermissionDenied(() =>
    setDoc(
      doc(
        cleanupScout.firestore,
        'datasets',
        dataset.datasetId,
        'shared_device_revocation_events',
        'spoofed-cleanup-attribution'
      ),
      {
        datasetId: dataset.datasetId,
        eventId: 'spoofed-cleanup-attribution',
        eventType: 'device-revocation',
        actorDeviceId: cleanupIdentity.deviceId,
        actorDisplayName: 'Spoofed display name',
        occurredAt: Date.now(),
        targetDeviceId: ordinaryIdentity.deviceId,
        targetDeviceDisplayName: ordinaryIdentity.displayName,
      }
    )
  );
  await assertPermissionDenied(() =>
    setDoc(
      doc(
        operatorFirestore,
        'datasets',
        dataset.datasetId,
        'shared_device_revocation_events',
        'operator-forged-revocation'
      ),
      {
        datasetId: dataset.datasetId,
        eventId: 'operator-forged-revocation',
        eventType: 'device-revocation',
        actorDeviceId: 'operator-console',
        actorDisplayName: 'Operator',
        occurredAt: Date.now(),
        targetDeviceId: ordinaryIdentity.deviceId,
        targetDeviceDisplayName: ordinaryIdentity.displayName,
      }
    )
  );
  await assert.rejects(
    ordinaryScout.client.revokeJoinedDevice({
      datasetId: dataset.datasetId,
      actorDeviceId: ordinaryIdentity.deviceId,
      targetDeviceId: cleanupIdentity.deviceId,
    }),
    /cleanup authority/u
  );
  const cleanupOrdinaryDeviceReference = doc(
    cleanupScout.firestore,
    'datasets',
    dataset.datasetId,
    'devices',
    ordinaryIdentity.deviceId
  );
  const ordinaryDeviceBeforeUnauditedRevocation = (
    await getDoc(cleanupOrdinaryDeviceReference)
  ).data();
  await assertPermissionDenied(() =>
    setDoc(cleanupOrdinaryDeviceReference, {
      ...ordinaryDeviceBeforeUnauditedRevocation,
      revokedAt: Date.now(),
    })
  );
  await assertPermissionDenied(() =>
    setDoc(cleanupOrdinaryDeviceReference, {
      ...ordinaryDeviceBeforeUnauditedRevocation,
      revokedAt: Date.now(),
      revocationEventId: 'missing-device-revocation-event',
    })
  );
  const revocation = await cleanupScout.client.revokeJoinedDevice({
    datasetId: dataset.datasetId,
    actorDeviceId: cleanupIdentity.deviceId,
    targetDeviceId: ordinaryIdentity.deviceId,
  });
  const revokedDeviceReference = doc(
    cleanupScout.firestore,
    'datasets',
    dataset.datasetId,
    'devices',
    ordinaryIdentity.deviceId
  );
  const revokedDevice = (await getDoc(revokedDeviceReference)).data();
  await assert.rejects(
    ordinaryScout.client.pullChanges({
      datasetId: dataset.datasetId,
      deviceId: ordinaryIdentity.deviceId,
      afterCursor: 0,
    }),
    /revoked|disconnect/i
  );
  assert.equal(
    revokedDevice.revocationEventId,
    revocation.event.eventId,
    'the revoked device must durably reference its paired audit event'
  );
  const {
    revokedAt: _revokedAt,
    revocationEventId: _revocationEventId,
    ...unrevokedDevice
  } = revokedDevice;
  await assertPermissionDenied(() => setDoc(revokedDeviceReference, unrevokedDevice));
  const revocationEventReference = doc(
    operatorFirestore,
    'datasets',
    dataset.datasetId,
    'dataset_events',
    revocation.event.eventId
  );
  await assertPermissionDenied(() =>
    setDoc(revocationEventReference, {
      ...revocation.event,
      actorDisplayName: 'rewritten audit history',
    })
  );
  await assertPermissionDenied(() => deleteDoc(revocationEventReference));
  await assertPermissionDenied(() =>
    cleanupScout.client.submitRejoinRecoveryBatch({
      datasetId: dataset.datasetId,
      deviceId: cleanupIdentity.deviceId,
      revokedDeviceId: ordinaryIdentity.deviceId,
      documents: [
        {
          documentId: 'cross-owner-rejoin-entry',
          documentType: 'match-scouting-entry',
          scopeKey: '2026test',
          tombstone: false,
          payload: matchScoutingPayload('cross-owner-rejoin-entry', { eventKey: '2026test', comments: 'must not cross Auth ownership' }),
        },
      ],
    })
  );
  const rejoinedIdentity = await ordinaryScout.client.joinDataset({
    ...admissionCredentialFor(dataset, validCredential),
    deviceId: 'ordinary-rejoined-device',
    deviceDisplayName: 'Ordinary member rejoined',
  });
  assert.equal(rejoinedIdentity.deviceId, 'ordinary-rejoined-device');
  await assertPermissionDenied(() =>
    setDoc(
      doc(
        ordinaryScout.firestore,
        'datasets',
        dataset.datasetId,
        'rejoin_recovery_batches',
        'forged-active-origin'
      ),
      {
        batchId: 'forged-active-origin',
        datasetId: dataset.datasetId,
        revokedDeviceId: ordinaryIdentity.deviceId,
        submittedByDeviceId: rejoinedIdentity.deviceId,
        submittedAt: Date.now(),
        entryIds: ['missing-forged-entry'],
      }
    )
  );
  await assert.rejects(
    ordinaryScout.client.submitRejoinRecoveryBatch({
      datasetId: dataset.datasetId,
      deviceId: rejoinedIdentity.deviceId,
      revokedDeviceId: ordinaryIdentity.deviceId,
      documents: Array.from({ length: 6 }, (_, index) => ({
        documentId: `over-limit-rejoin-submission-${index}`,
        documentType: 'match-scouting-entry',
        scopeKey: '2026test',
        tombstone: false,
        payload: matchScoutingPayload(`over-limit-rejoin-submission-${index}`, { eventKey: '2026test', comments: `over-limit Rejoin submission ${index}` }),
      })),
    }),
    /limited to 5 per operation/u
  );
  const rejoinBatch = await ordinaryScout.client.submitRejoinRecoveryBatch({
    datasetId: dataset.datasetId,
    deviceId: rejoinedIdentity.deviceId,
    revokedDeviceId: ordinaryIdentity.deviceId,
    documents: [
      {
        documentId: 'rejoin-contract-entry',
        documentType: 'match-scouting-entry',
        scopeKey: '2026test',
        tombstone: false,
        payload: matchScoutingPayload('rejoin-contract-entry', { eventKey: '2026test', comments: 'recovered offline entry' }),
      },
    ],
  });
  const rejoinBatchReference = doc(
    cleanupScout.firestore,
    'datasets',
    dataset.datasetId,
    'rejoin_recovery_batches',
    rejoinBatch.batchId
  );
  const storedRejoinBatch = (await getDoc(rejoinBatchReference)).data();
  assert.equal(storedRejoinBatch.entries, undefined);
  assert.equal(storedRejoinBatch.status, undefined);
  assert.deepEqual(storedRejoinBatch.entryIds, [rejoinBatch.entries[0].entryId]);
  const rejoinEntryReference = doc(
    rejoinBatchReference,
    'entries',
    rejoinBatch.entries[0].entryId
  );
  const storedRejoinEntry = (await getDoc(rejoinEntryReference)).data();
  assert.equal(storedRejoinEntry.datasetId, dataset.datasetId);
  assert.equal(storedRejoinEntry.batchId, rejoinBatch.batchId);
  assert.equal(storedRejoinEntry.revokedDeviceId, ordinaryIdentity.deviceId);
  assert.equal(storedRejoinEntry.submittedByDeviceId, rejoinedIdentity.deviceId);
  await assertPermissionDenied(() => publishRawCanonicalRevision({
    firestore: cleanupScout.firestore, datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId, documentReference: canonicalReference,
    revisionDelta: 1, comment: 'a pending review cannot authorize an unrelated payload',
    authoritativeReplacement: {
      kind: 'rejoin-review', sourceId: rejoinBatch.batchId, entryId: rejoinBatch.entries[0].entryId,
    },
    reviewEntryReference: rejoinEntryReference,
  }));
  await assertPermissionDenied(() =>
    setDoc(rejoinEntryReference, {
      ...storedRejoinEntry,
      document: {
        ...storedRejoinEntry.document,
        payload: { ...storedRejoinEntry.document.payload, comments: 'rewritten submitted Rejoin entry' },
      },
    })
  );
  await assertPermissionDenied(() =>
    setDoc(rejoinEntryReference, {
      ...storedRejoinEntry,
      status: 'imported',
    })
  );
  await assertPermissionDenied(() =>
    setDoc(rejoinBatchReference, {
      ...storedRejoinBatch,
      entryIds: [...storedRejoinBatch.entryIds, 'injected-manifest-entry'],
    })
  );
  await assertPermissionDenied(() =>
    setDoc(doc(rejoinBatchReference, 'entries', 'injected-child-entry'), {
      ...storedRejoinEntry,
      entryId: 'injected-child-entry',
      document: {
        ...storedRejoinEntry.document,
        documentId: 'injected-child-document',
      },
    })
  );
  await assert.rejects(
    cleanupScout.client.reviewRejoinRecoveryBatch({
      datasetId: dataset.datasetId,
      deviceId: cleanupIdentity.deviceId,
      batchId: rejoinBatch.batchId,
      decisions: Array.from({ length: 6 }, (_, index) => ({
        entryId: `over-limit-${index}`,
        action: 'reject',
      })),
    }),
    /limited to 5 per operation/u
  );
  await assertPermissionDenied(() =>
    setDoc(rejoinBatchReference, {
      ...storedRejoinBatch,
      submittedByDeviceId: cleanupIdentity.deviceId,
    })
  );
  const heldRejoinBatch = await cleanupScout.client.reviewRejoinRecoveryBatch({
    datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId,
    batchId: rejoinBatch.batchId,
    decisions: [{ entryId: rejoinBatch.entries[0].entryId, action: 'reject' }],
  });
  assert.equal(heldRejoinBatch.entries[0].status, 'held');
  const reconsideredRejoinBatch = await cleanupScout.client.reconsiderRejectedRejoinEntries({
    datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId,
    batchId: rejoinBatch.batchId,
    entryIds: [rejoinBatch.entries[0].entryId],
  });
  assert.equal(reconsideredRejoinBatch.entries[0].status, 'pending');
  await cleanupScout.client.pushDocuments({
    datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId,
    documents: [storedRejoinEntry.document],
  });
  const pendingReviewDocumentReference = doc(cleanupScout.firestore, 'datasets', dataset.datasetId,
    'documents', `match-scouting-entry_${storedRejoinEntry.document.documentId}`);
  await assertPermissionDenied(() => publishRawCanonicalRevision({
    firestore: cleanupScout.firestore, datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId, documentReference: pendingReviewDocumentReference,
    revisionDelta: 1,
    payloadOverride: { ...storedRejoinEntry.document.payload, comments: 'not the reviewed payload' },
    authoritativeReplacement: {
      kind: 'rejoin-review', sourceId: rejoinBatch.batchId, entryId: rejoinBatch.entries[0].entryId,
    },
    reviewEntryReference: rejoinEntryReference,
  }));
  assert.equal((await getDoc(rejoinEntryReference)).data().status, 'pending',
    'forged review publication must roll back the paired entry transition');
  const importedRejoinBatch = await cleanupScout.client.reviewRejoinRecoveryBatch({
    datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId,
    batchId: rejoinBatch.batchId,
    decisions: [
      {
        entryId: rejoinBatch.entries[0].entryId,
        action: 'approve',
        resolution: 'use-submitted',
      },
    ],
  });
  assert.equal(importedRejoinBatch.entries[0].status, 'imported');
  const importedReference = doc(cleanupScout.firestore, 'datasets', dataset.datasetId,
    'documents', `match-scouting-entry_${storedRejoinEntry.document.documentId}`);
  const importedDocument = (await getDoc(importedReference)).data();
  const importedChange = (await getDoc(doc(cleanupScout.firestore, 'datasets', dataset.datasetId,
    'document_changes', String(importedDocument.lastChangeCursor)))).data();
  const reviewMarker = {
    kind: 'rejoin-review', sourceId: rejoinBatch.batchId, entryId: rejoinBatch.entries[0].entryId,
  };
  assert.deepEqual(importedChange.authoritativeReplacement, reviewMarker);
  await assertPermissionDenied(() => publishRawCanonicalRevision({
    firestore: cleanupScout.firestore, datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId, documentReference: importedReference,
    revisionDelta: 1, comment: 'cannot replay a completed review',
    authoritativeReplacement: reviewMarker,
  }));

  const maximumReviewBatch = await ordinaryScout.client.submitRejoinRecoveryBatch({
    datasetId: dataset.datasetId, deviceId: rejoinedIdentity.deviceId,
    revokedDeviceId: ordinaryIdentity.deviceId,
    documents: Array.from({ length: 5 }, (_, index) => ({
      documentType: 'match-scouting-entry', documentId: `max-review-${index}`,
      scopeKey: '2026test', tombstone: false,
      payload: matchScoutingPayload(`max-review-${index}`, { eventKey: '2026test' }),
    })),
  });
  const maximumReviewed = await cleanupScout.client.reviewRejoinRecoveryBatch({
    datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId,
    batchId: maximumReviewBatch.batchId,
    decisions: maximumReviewBatch.entries.map(entry => ({
      entryId: entry.entryId, action: 'approve', resolution: 'use-submitted',
    })),
  });
  assert.ok(maximumReviewed.entries.every(entry => entry.status === 'imported'),
    'the maximum five-entry authoritative review must fit Rules evaluation limits');

  const validProfilePayload = {
    scout: {
      name: 'Rules Profile', stakes: 0, stakesFromPredictions: 0, totalPredictions: 0,
      correctPredictions: 0, currentStreak: 0, longestStreak: 0, detailedCommentsCount: 0,
      createdAt: 1, lastUpdated: 1,
    }, predictions: [], achievements: [],
  };
  const profileId = 'rules profile';
  await cleanupScout.client.pushDocuments({
    datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId,
    documents: [{ documentId: profileId, documentType: 'scout-profile', tombstone: false,
      payload: validProfilePayload }],
  });
  const profileReference = doc(cleanupScout.firestore, 'datasets', dataset.datasetId,
    'documents', `scout-profile_${profileId}`);
  await publishRawCanonicalRevision({
    firestore: cleanupScout.firestore, datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId, documentReference: profileReference, revisionDelta: 1,
    payloadOverride: { ...validProfilePayload, predictions: [null] },
  });
  const poisonedProfile = (await getDoc(profileReference)).data();
  const { assertCanonicalDocumentPayload } = await vite.ssrLoadModule(
    '/src/core/sync/canonicalDocumentValidation.ts');
  const { normalizeScoutProfileName } = await vite.ssrLoadModule(
    '/src/core/sync/canonicalDocumentIdentity.ts');
  const { MATCH_UPLOAD_BATCH_SIZE } = await vite.ssrLoadModule('/src/core/sync/matchUpload.ts');
  assert.throws(() => assertCanonicalDocumentPayload(poisonedProfile), /prediction 0 must be an object/u);
  await cleanupScout.client.cleanupCanonicalDocuments({
    datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId,
    targets: [{ documentType: 'scout-profile', documentId: profileId }],
    reason: 'cleanup a malformed nested payload admitted by feasible base Rules',
  });
  const poisonHistory = await cleanupScout.client.pullChanges({
    datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId,
    afterCursor: poisonedProfile.lastChangeCursor - 1,
  });
  assert.equal(poisonHistory.changes[0].document.tombstone, false);
  assert.throws(() => assertCanonicalDocumentPayload(poisonHistory.changes[0].document),
    /prediction 0 must be an object/u);
  assert.equal(poisonHistory.changes[1].document.tombstone, true);
  assert.doesNotThrow(() => assertCanonicalDocumentPayload(poisonHistory.changes[1].document));

  const nonJsonDocumentId = 'non-json-game-data';
  const nonJsonPayload = matchScoutingPayload(nonJsonDocumentId, { eventKey: '2026test' });
  await cleanupScout.client.pushDocuments({
    datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId,
    documents: [{ documentId: nonJsonDocumentId, documentType: 'match-scouting-entry',
      scopeKey: '2026test', tombstone: false, payload: nonJsonPayload }],
  });
  const nonJsonReference = doc(cleanupScout.firestore, 'datasets', dataset.datasetId,
    'documents', `match-scouting-entry_${nonJsonDocumentId}`);
  await assertPermissionDenied(() => publishRawCanonicalRevision({
    firestore: cleanupScout.firestore, datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId, documentReference: nonJsonReference, revisionDelta: 1,
    payloadOverride: { ...nonJsonPayload, gameData: { bad: Number.NaN } },
  }));
  await publishRawCanonicalRevision({
    firestore: cleanupScout.firestore, datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId, documentReference: nonJsonReference, revisionDelta: 1,
    payloadOverride: { ...nonJsonPayload, gameData: { bad: Number.POSITIVE_INFINITY } },
  });
  const nonJsonDocument = (await getDoc(nonJsonReference)).data();
  assert.equal(nonJsonDocument.payload.gameData.bad, Number.POSITIVE_INFINITY,
    'Firestore accepts non-JSON numbers through raw SDK writes');
  assert.throws(() => assertCanonicalDocumentPayload(nonJsonDocument), /finite JSON/u);
  await cleanupScout.client.cleanupCanonicalDocuments({
    datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId,
    targets: [{ documentType: 'match-scouting-entry', documentId: nonJsonDocumentId }],
    reason: 'remove non-JSON historic payload from cleanup tombstone',
  });
  const nonJsonCleanupHistory = await cleanupScout.client.pullChanges({
    datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId,
    afterCursor: nonJsonDocument.lastChangeCursor - 1,
  });
  assert.throws(() => assertCanonicalDocumentPayload(nonJsonCleanupHistory.changes[0].document),
    /finite JSON/u);
  assert.equal(nonJsonCleanupHistory.changes[1].document.tombstone, true);
  assert.equal(nonJsonCleanupHistory.changes[1].document.payload, null,
    'cleanup tombstones must not retain poisoned historic payloads');
  assert.doesNotThrow(() => assertCanonicalDocumentPayload(nonJsonCleanupHistory.changes[1].document));

  const providerValues = [
    ['timestamp', Timestamp.fromMillis(1234)],
    ['geopoint', new GeoPoint(40.5, -74.5)],
    ['bytes', Bytes.fromUint8Array(new Uint8Array([0, 127, 255]))],
    ['reference', canonicalReference],
  ];
  for (const [kind, providerValue] of providerValues) {
    const documentId = `provider-value-${kind}`;
    const payload = matchScoutingPayload(documentId, { eventKey: '2026test' });
    await cleanupScout.client.pushDocuments({
      datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId,
      documents: [{ documentId, documentType: 'match-scouting-entry',
        scopeKey: '2026test', tombstone: false, payload }],
    });
    const reference = doc(cleanupScout.firestore, 'datasets', dataset.datasetId,
      'documents', `match-scouting-entry_${documentId}`);
    await publishRawCanonicalRevision({
      firestore: cleanupScout.firestore, datasetId: dataset.datasetId,
      deviceId: cleanupIdentity.deviceId, documentReference: reference, revisionDelta: 1,
      payloadOverride: { ...payload, gameData: { nested: [{ bad: providerValue }] } },
    });
    const poisoned = (await getDoc(reference)).data();
    assert.throws(() => assertCanonicalDocumentPayload(poisoned), /plain JSON objects/u,
      `${kind} passes provider admission but is not a canonical JSON payload`);
    await cleanupScout.client.cleanupCanonicalDocuments({
      datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId,
      targets: [{ documentType: 'match-scouting-entry', documentId }],
      reason: `remove historic ${kind} provider payload`,
    });
    const history = await cleanupScout.client.pullChanges({
      datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId,
      afterCursor: poisoned.lastChangeCursor - 1,
    });
    assert.equal(history.changes.length, 2);
    assert.throws(() => assertCanonicalDocumentPayload(history.changes[0].document),
      /plain JSON objects/u, `${kind} remains invalid in historic change replay`);
    assert.equal(history.changes[1].document.tombstone, true);
    assert.equal(history.changes[1].document.payload, null);
    assert.doesNotThrow(() => assertCanonicalDocumentPayload(history.changes[1].document));
    console.log(`Provider ${kind} admission and null-payload cleanup passed.`);
  }

  // Raw SDK callers cannot bypass event scope, profile identity or cleanup.
  const rawRevision = (documentReference, input) => publishRawCanonicalRevision({
    firestore: cleanupScout.firestore, datasetId: dataset.datasetId,
    deviceId: cleanupIdentity.deviceId, documentReference, revisionDelta: 1, ...input,
  });
  const documentReferenceFor = (documentType, documentId) => doc(
    cleanupScout.firestore, 'datasets', dataset.datasetId, 'documents', documentType + '_' + documentId
  );
  const pushAsCleanupScout = documents => cleanupScout.client.pushDocuments({
    datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId, documents,
  });
  const boundaryMatch = {
    documentId: 'rules-boundary-match', documentType: 'match-scouting-entry',
    scopeKey: '2026test', tombstone: false,
    payload: matchScoutingPayload('rules-boundary-match', { eventKey: '2026test' }),
  };
  const boundaryPit = {
    documentId: '2026test:3314', documentType: 'pit-scouting-entry',
    scopeKey: '2026test', tombstone: false,
    payload: { id: 'pit-3314', teamNumber: 3314, eventKey: '2026test', scoutName: 'Scout',
      timestamp: 1, gameData: {} },
  };
  await pushAsCleanupScout([boundaryMatch, boundaryPit]);
  for (const { documentType, documentId, payload } of [boundaryMatch, boundaryPit]) {
    const reference = documentReferenceFor(documentType, documentId);
    await assertPermissionDenied(() => rawRevision(reference, {
      payloadOverride: { ...payload, eventKey: '2026other' },
    }));
    await rawRevision(reference, { payloadOverride: { ...payload, eventKey: ' 2026TEST ' } });
  }

  const profileFor = name => ({ ...validProfilePayload, scout: { ...validProfilePayload.scout, name } });
  const boundaryProfiles = ['Ann  Lee', 'Zoë Ångström', 'Ｆｕｌｌ Width'];
  await pushAsCleanupScout(boundaryProfiles.map(name => ({
    documentId: normalizeScoutProfileName(name), documentType: 'scout-profile', tombstone: false,
    payload: profileFor(name),
  })));
  await assertPermissionDenied(() => rawRevision(documentReferenceFor('scout-profile', 'ann lee'), {
    payloadOverride: profileFor('Bob'),
  }));
  await rawRevision(documentReferenceFor('scout-profile', 'ann lee'), {
    payloadOverride: profileFor(' ANN  Lee '),
  });

  const boundaryTargets = [
    { documentType: 'match-scouting-entry', documentId: boundaryMatch.documentId },
    { documentType: 'scout-profile', documentId: 'ann lee' },
  ];
  const { cleanedDocuments } = await cleanupScout.client.cleanupCanonicalDocuments({
    datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId, targets: boundaryTargets,
    reason: 'verify that raw uploads cannot undo a deletion',
  });
  const deletedMatch = documentReferenceFor('match-scouting-entry', boundaryMatch.documentId);
  const deletedRevision = cleanedDocuments[0].revision;
  for (const rescoutAfterRevision of [undefined, deletedRevision - 1, deletedRevision + 1])
    await assertPermissionDenied(() => rawRevision(deletedMatch, {
      payloadOverride: boundaryMatch.payload, rescoutAfterRevision,
    }));
  await assertPermissionDenied(() => rawRevision(deletedMatch, {
    payloadOverride: { ...boundaryMatch.payload, eventKey: '2026other' },
    scopeKeyOverride: '2026other', rescoutAfterRevision: deletedRevision,
  }));
  await assertPermissionDenied(() => rawRevision(documentReferenceFor('scout-profile', 'ann lee'), {
    payloadOverride: profileFor('Ann Lee'), rescoutAfterRevision: cleanedDocuments[1].revision,
  }));
  assert.equal((await getDoc(deletedMatch)).data().tombstone, true);
  const rescouted = await pushAsCleanupScout([
    { ...boundaryMatch, rescoutAfterRevision: deletedRevision },
  ]);
  assert.equal(rescouted.committed[0].revision, deletedRevision + 1);
  const rescoutHistory = await cleanupScout.client.pullChanges({
    datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId,
    afterCursor: rescouted.cursor - 1,
  });
  assert.equal(rescoutHistory.changes[0].rescoutAfterRevision, deletedRevision,
    'the shared history names the deletion that was replaced');
  await assertPermissionDenied(() => rawRevision(documentReferenceFor('match-scouting-entry', nonJsonDocumentId), {
    payloadOverride: nonJsonPayload,
  }));

  // The largest rescout batch must still fit the Rules evaluation limits.
  const maximumBatch = Array.from({ length: MATCH_UPLOAD_BATCH_SIZE }, (_, index) => ({
    ...boundaryMatch, documentId: 'rescout-batch-' + index,
    payload: { ...boundaryMatch.payload, id: 'rescout-batch-' + index },
  }));
  await pushAsCleanupScout(maximumBatch);
  const cleanedBatch = await cleanupScout.client.cleanupCanonicalDocuments({
    datasetId: dataset.datasetId, deviceId: cleanupIdentity.deviceId,
    targets: maximumBatch.map(({ documentType, documentId }) => ({ documentType, documentId })),
    reason: 'verify the largest rescout batch',
  });
  const rescoutedBatch = await pushAsCleanupScout(maximumBatch.map((document, index) => ({
    ...document, rescoutAfterRevision: cleanedBatch.cleanedDocuments[index].revision,
  })));
  assert.equal(rescoutedBatch.committed.length, MATCH_UPLOAD_BATCH_SIZE);
  await pushAsCleanupScout(Array.from({ length: MATCH_UPLOAD_BATCH_SIZE }, (_, index) => ({
    documentId: 'batch scout ' + index, documentType: 'scout-profile', tombstone: false,
    payload: profileFor('Batch Scout ' + index),
  })));

  await assertPermissionDenied(() => getDoc(doc(ordinaryScout.firestore, ...invitePath)));
  await assertPermissionDenied(() =>
    setDoc(doc(ordinaryScout.firestore, ...invitePath), { secret: 'invalid' })
  );
  const rotatedCredential = await operatorClient.rotateJoinCredential({
    ownerInvite: {},
    datasetId: dataset.datasetId,
    operatorDeviceId: 'operator-console',
    previousCredentialId: validCredential.credentialId,
  });
  assert.ok(
    (await operatorBackend.getOwnerInvite(dataset.datasetId))?.credential.secret ===
      rotatedCredential.secret
  );
  const revokedCredentialScout = createScoutClient(
    createFirebaseScoutRemoteSyncClient,
    'revoked-credential'
  );
  await assertCredentialRejected(() =>
    revokedCredentialScout.client.joinDataset({
      ...admissionCredentialFor(dataset, validCredential),
      deviceId: 'revoked-credential-device',
      deviceDisplayName: 'Revoked credential device',
    })
  );
  const replacementScout = createScoutClient(createFirebaseScoutRemoteSyncClient, 'replacement');
  await replacementScout.client.joinDataset({
    ...admissionCredentialFor(dataset, rotatedCredential),
    deviceId: 'replacement-device',
    deviceDisplayName: 'Replacement credential device',
  });

  const strandedScout = await createAuthenticatedRawClient(uniqueAppName('stranded-proof'));
  const strandedUser = strandedScout.auth.currentUser;
  assert.ok(strandedUser);
  const strandedAt = Date.now();
  const strandedReference = doc(
    strandedScout.firestore,
    'datasets',
    dataset.datasetId,
    'join_proofs',
    strandedUser.uid
  );
  await setDoc(strandedReference, {
    datasetId: dataset.datasetId,
    uid: strandedUser.uid,
    deviceId: 'stranded-proof-device',
    credentialId: rotatedCredential.credentialId,
    credentialSecret: rotatedCredential.secret,
    createdAt: strandedAt,
    expiresAt: Timestamp.fromMillis(strandedAt + 300_000),
  });
  const strandedProof = (await adminFirestore.doc(strandedReference.path).get()).data();
  assert.equal(
    strandedProof?.expiresAt.toMillis(),
    strandedAt + 300_000,
    'proofs need a Timestamp TTL fallback'
  );
  await deleteDoc(strandedReference);
  assert.equal((await adminFirestore.doc(strandedReference.path).get()).exists, false);

  const otherOperatorAppName = uniqueAppName('other-operator');
  const otherOperatorBackend = createFirebaseUtilitiesBackend({
    ...emulatorConfig,
    appName: otherOperatorAppName,
  });
  const otherOperator = otherOperatorBackend.operator;
  const otherOperatorApp = getApp(otherOperatorAppName);
  appsToDelete.push(otherOperatorApp);
  await otherOperatorBackend.createEmulatorOperator(
    `other-${Date.now()}@example.test`,
    'correct-horse-battery-staple'
  );
  await assertPermissionDenied(() => otherOperator.getDatasetHealth(dataset.datasetId));
  await assertPermissionDenied(() => getDoc(doc(getFirestore(otherOperatorApp), ...invitePath)));

  const ownedDatasets = await operatorBackend.listOwnedDatasets();
  assert.deepEqual(
    ownedDatasets.map(owned => owned.datasetId).sort(),
    [dataset.datasetId, crossDataset.datasetId].sort(),
    'the operator-owned query must reopen only datasets owned by the session'
  );
  await operatorBackend.signOut();
  assert.equal(operatorBackend.getCurrentSession(), null);
  await operatorBackend.signInWithEmailPassword(operatorEmail, operatorPassword);
  assert.equal((await operatorBackend.listOwnedDatasets()).length, 2);
  assert.equal(
    (await operatorClient.getDatasetHealth(dataset.datasetId)).datasetId,
    dataset.datasetId
  );

  await assertPermissionDenied(() =>
    getDoc(
      doc(cleanupScout.firestore, 'datasets', dataset.datasetId, 'snapshots', 'never-in-firestore')
    )
  );

  const serverAppName = uniqueAppName('server-local');
  const serverApp = initializeApp(firebase, serverAppName);
  appsToDelete.push(serverApp);
  const serverAuth = getAuth(serverApp);
  connectAuthEmulator(serverAuth, `http://${authHost}:${authPort}`, {
    disableWarnings: true,
  });
  const serverEmail = `server-local-${Date.now()}@example.test`;
  const serverPassword = 'server-local-correct-horse-battery-staple';
  const serverUser = await adminAuth.createUser({
    email: serverEmail,
    password: serverPassword,
  });
  await adminAuth.setCustomUserClaims(serverUser.uid, { maneuverServerLocal: true });
  await signInWithEmailAndPassword(serverAuth, serverEmail, serverPassword);
  await serverAuth.currentUser.getIdToken(true);
  const inMemorySnapshots = new Map();
  const pendingSnapshotPublications = new Map();
  const memorySnapshotStore = {
    async stage(publication) {
      const { snapshot, event } = publication;
      pendingSnapshotPublications.set(`${snapshot.dataset.datasetId}:${snapshot.snapshotId}`, publication);
      return { datasetId: snapshot.dataset.datasetId, snapshotId: snapshot.snapshotId, eventId: event.eventId };
    },
    async complete(receipt) {
      const key = `${receipt.datasetId}:${receipt.snapshotId}`;
      if (inMemorySnapshots.has(key)) return;
      const publication = pendingSnapshotPublications.get(key);
      assert.equal(publication.event.eventId, receipt.eventId);
      inMemorySnapshots.set(key, publication.snapshot);
      pendingSnapshotPublications.delete(key);
    },
    async listPending(datasetId) {
      return [...pendingSnapshotPublications.values()].filter(value => value.snapshot.dataset.datasetId === datasetId);
    },
    async list(datasetId) {
      return [...inMemorySnapshots.values()].filter(snapshot => snapshot.dataset.datasetId === datasetId).map(snapshot => ({
        snapshotId: snapshot.snapshotId, snapshotLabel: snapshot.snapshotLabel,
        createdAt: snapshot.createdAt, createdBy: snapshot.createdBy,
        datasetId, datasetDisplayName: snapshot.dataset.displayName,
        cursor: snapshot.cursor, documentCount: snapshot.documents.length,
      }));
    },
    async get(datasetId, snapshotId) {
      return inMemorySnapshots.get(`${datasetId}:${snapshotId}`);
    },
  };
  const serverClient = createFirebaseServerLocalRecoveryClient(
    {
      firebase,
      firestoreEmulator: { host: firestoreHost, port: firestorePort },
      appName: serverAppName,
    },
    {
      restoreOwnerUid: operatorSession.uid,
      snapshotStore: memorySnapshotStore,
    }
  );
  const serverFirestore = getFirestore(serverApp);
  const completedArchive = await serverClient.createPortableDatasetSnapshotServerLocal({
    datasetId: dataset.datasetId,
    actorDeviceId: 'server-local-contract', actorDisplayName: 'Server-local contract',
    snapshotLabel: 'Completed before pending failure',
  });
  const pendingSnapshot = { ...completedArchive, snapshotId: 'pending-archive-contract', snapshotLabel: 'Pending archive' };
  const pendingEvent = {
    datasetId: dataset.datasetId, eventId: 'pending-archive-backup', eventType: 'backup',
    actorDeviceId: pendingSnapshot.createdBy.actorDeviceId,
    actorDisplayName: pendingSnapshot.createdBy.actorDisplayName,
    occurredAt: pendingSnapshot.createdAt,
    snapshotId: pendingSnapshot.snapshotId, snapshotLabel: pendingSnapshot.snapshotLabel,
  };
  await memorySnapshotStore.stage({ snapshot: pendingSnapshot, event: pendingEvent });
  const pendingEventReference = adminFirestore.doc(`datasets/${dataset.datasetId}/dataset_events/${pendingEvent.eventId}`);
  await pendingEventReference.set({ ...pendingEvent, snapshotLabel: 'Conflicting event identity' });
  const reopenedArchiveClient = createFirebaseServerLocalRecoveryClient({
    firebase, firestoreEmulator: { host: firestoreHost, port: firestorePort }, appName: serverAppName,
  }, { restoreOwnerUid: operatorSession.uid, snapshotStore: memorySnapshotStore });
  assert.deepEqual(
    (await reopenedArchiveClient.listPortableDatasetSnapshotsServerLocal(dataset.datasetId)).map(item => item.snapshotId),
    [completedArchive.snapshotId], 'a failed pending publication cannot hide an unrelated completed archive after restart'
  );
  assert.deepEqual(await reopenedArchiveClient.getPortableDatasetSnapshotServerLocal(dataset.datasetId, completedArchive.snapshotId), completedArchive);
  await assert.rejects(reopenedArchiveClient.getPortableDatasetSnapshotServerLocal(dataset.datasetId, pendingSnapshot.snapshotId), /identity collision/);
  assert.equal(pendingSnapshotPublications.size, 1, 'a failed pending receipt remains retryable');
  await pendingEventReference.set(pendingEvent);
  await Promise.all([
    reopenedArchiveClient.listPortableDatasetSnapshotsServerLocal(dataset.datasetId),
    reopenedArchiveClient.listPortableDatasetSnapshotsServerLocal(dataset.datasetId),
  ]);
  assert.deepEqual(await reopenedArchiveClient.getPortableDatasetSnapshotServerLocal(dataset.datasetId, pendingSnapshot.snapshotId), pendingSnapshot);
  assert.equal(pendingSnapshotPublications.size, 0);
  assert.deepEqual((await pendingEventReference.get()).data(), pendingEvent,
    'concurrent reconciliation retains exactly one matching immutable Backup event');
  const serverCanonicalReference = doc(
    serverFirestore,
    'datasets',
    dataset.datasetId,
    'documents',
    'match-scouting-entry_rules-contract-entry'
  );
  const serverCanonicalDocument = (await getDoc(serverCanonicalReference)).data();
  await assertPermissionDenied(() =>
    setDoc(serverCanonicalReference, {
      ...serverCanonicalDocument,
      revision: serverCanonicalDocument.revision + 2,
    })
  );
  await assertPermissionDenied(() =>
    setDoc(serverCanonicalReference, {
      ...serverCanonicalDocument,
      revision: serverCanonicalDocument.revision - 1,
    })
  );
  await assertPermissionDenied(() =>
    setDoc(serverCanonicalReference, {
      ...serverCanonicalDocument,
      revision: serverCanonicalDocument.revision + 1,
      payload: null,
    })
  );
  await assertPermissionDenied(() =>
    setDoc(serverCanonicalReference, {
      ...serverCanonicalDocument,
      revision: serverCanonicalDocument.revision + 1,
      scopeKey: '',
    })
  );
  await assertPermissionDenied(() =>
    setDoc(serverCanonicalReference, {
      ...serverCanonicalDocument,
      revision: serverCanonicalDocument.revision + 1,
      updatedByDeviceId: '',
    })
  );
  const halfCreatedDatasetId = `half-created-${Date.now()}`;
  await assertPermissionDenied(() =>
    setDoc(doc(serverFirestore, 'datasets', halfCreatedDatasetId), {
      datasetId: halfCreatedDatasetId,
      displayName: 'Must remain absent',
      createdAt: Date.now(),
      createdByDeviceId: 'server-local-contract',
      ownerUid: operatorSession.uid,
    })
  );
  const absentResetDatasetId = `absent-reset-${Date.now()}`;
  await assert.rejects(
    () =>
      serverClient.resetDatasetForRejoinServerLocal({
        datasetId: absentResetDatasetId,
        typedDatasetName: 'Absent reset target',
        actorDeviceId: 'server-local-contract',
        actorDisplayName: 'Server-local contract',
      }),
    /dataset not found/u
  );
  assert.equal(
    (
      await adminFirestore
        .doc(`datasets/${absentResetDatasetId}/metadata/mutation_lock`)
        .get()
    ).exists,
    false,
    'an absent Global rejoin reset must not strand a failed mutation lock'
  );
  const reset = await serverClient.resetDatasetForRejoinServerLocal({
    datasetId: dataset.datasetId,
    typedDatasetName: dataset.displayName,
    actorDeviceId: 'server-local-contract',
    actorDisplayName: 'Server-local contract',
  });
  const storedResetCredential = (
    await adminFirestore
      .doc(
        `datasets/${dataset.datasetId}/credentials/${reset.replacementJoinCredential.credentialId}`
      )
      .get()
  ).data();
  assert.equal(storedResetCredential?.secret, undefined);
  assert.ok(
    (await operatorBackend.getOwnerInvite(dataset.datasetId))?.credential.secret ===
      reset.replacementJoinCredential.secret
  );
  assert.equal(
    storedResetCredential?.secretHash,
    createHash('sha256').update(reset.replacementJoinCredential.secret).digest('hex'),
    'global reset keeps the admission credential record hash-only'
  );
  const storedResetEvent = (
    await adminFirestore
      .doc(`datasets/${dataset.datasetId}/dataset_events/${reset.event.eventId}`)
      .get()
  ).data();
  assert.deepEqual(storedResetEvent, reset.event, 'Global reset audit event must be durable');
  assert.equal(storedResetEvent?.actorDeviceId, 'server-local-contract');
  assert.equal(storedResetEvent?.actorDisplayName, 'Server-local contract');
  assert.equal(storedResetEvent?.revokedDeviceCount, reset.revokedDeviceIds.length);
  assert.equal(
    storedResetEvent?.revokedJoinCredentialCount,
    reset.revokedJoinCredentialIds.length
  );
  assert.equal(
    storedResetEvent?.replacementJoinCredentialId,
    reset.replacementJoinCredential.credentialId
  );
  await adminAuth.deleteUser(serverUser.uid);

  await deleteAdminApp(adminApp);
  console.log('Remote sync authenticated Firebase Rules conformance contract passed.');
} finally {
  await vite.close();
  for (const app of [...new Set(appsToDelete)]) {
    try {
      await terminate(getFirestore(app));
    } catch {
      // The app may have been a raw Auth-only failure path.
    }
    await deleteApp(app).catch(() => undefined);
  }
}

function createScoutClient(factory, label) {
  const appName = uniqueAppName(label);
  const client = factory({ ...emulatorConfig, appName });
  const app = getApp(appName);
  appsToDelete.push(app);

  return { client, auth: getAuth(app), firestore: getFirestore(app) };
}

function createRawClient(appName) {
  const app = initializeApp(firebase, appName);
  appsToDelete.push(app);
  const auth = getAuth(app);
  const firestore = getFirestore(app);
  connectAuthEmulator(auth, `http://${authHost}:${authPort}`, { disableWarnings: true });
  connectFirestoreEmulator(firestore, firestoreHost, firestorePort);
  return { auth, firestore };
}

async function createAuthenticatedRawClient(appName) {
  const client = createRawClient(appName);
  await signInAnonymously(client.auth);

  return client;
}

function admissionCredentialFor(dataset, credential, secret = credential.secret) {
  return {
    datasetId: dataset.datasetId,
    credentialId: credential.credentialId,
    credentialSecret: secret,
  };
}

async function assertPermissionDenied(action) {
  await assert.rejects(action, /permission-denied|PERMISSION_DENIED/u);
}

async function assertCredentialRejected(action) {
  await assert.rejects(action, /credential was rejected.*invalid, expired, or revoked/u);
}

function uniqueAppName(label) {
  return `remote-sync-rules-${label}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function publishRawCanonicalRevision({
  firestore,
  datasetId,
  deviceId,
  documentReference,
  revisionDelta,
  comment,
  authoritativeReplacement,
  payloadOverride,
  scopeKeyOverride,
  rescoutAfterRevision,
  reviewEntryReference,
}) {
  const cursorReference = doc(firestore, 'datasets', datasetId, 'metadata', 'cursor');
  return runTransaction(firestore, async transaction => {
    const [cursorSnapshot, documentSnapshot] = await Promise.all([
      transaction.get(cursorReference),
      transaction.get(documentReference),
    ]);
    const currentDocument = documentSnapshot.data();
    const nextCursor = cursorSnapshot.data().currentCursor + 1;
    const changedAt = Date.now();
    const nextDocument = {
      ...currentDocument,
      revision: currentDocument.revision + revisionDelta,
      updatedAt: changedAt,
      updatedByDeviceId: deviceId,
      tombstone: false,
      payload: payloadOverride ?? { ...currentDocument.payload, comments: comment },
      ...(scopeKeyOverride === undefined ? {} : { scopeKey: scopeKeyOverride }),
      lastChangeCursor: nextCursor,
    };
    transaction.set(documentReference, nextDocument);
    transaction.set(
      doc(firestore, 'datasets', datasetId, 'document_changes', String(nextCursor)),
      {
        datasetId,
        cursor: nextCursor,
        documentId: nextDocument.documentId,
        documentType: nextDocument.documentType,
        revision: nextDocument.revision,
        changedAt,
        operation: 'upsert',
        ...(authoritativeReplacement ? { authoritativeReplacement } : {}),
        ...(rescoutAfterRevision === undefined ? {} : { rescoutAfterRevision }),
        document: nextDocument,
      }
    );
    transaction.set(cursorReference, { currentCursor: nextCursor });
    if (reviewEntryReference) transaction.update(reviewEntryReference, { status: 'imported' });
  });
}
