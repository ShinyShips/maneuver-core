import { FirebaseAuthenticatedAccess } from './firebaseAuthenticatedAccess';
import { FirestoreDatasetVersions } from './firestoreDatasetVersions';
import { getApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  getDoc,
  getDocs,
  getFirestore,
  query,
  runTransaction,
  where,
} from 'firebase/firestore';
import type {
  DatasetJoinCredential,
  DatasetOperatorClient,
  JoinedDeviceIdentity,
  TeamDataset,
} from '../types';
import { hashFirebaseCredentialSecret } from './firebaseCredentialSecurity';
import {
  createOwnerMaintenanceClient,
  createFirebaseDatasetOperatorClient,
} from './firebaseRemoteSyncAdapter';
import {
  credentialsCollection,
  accessEpoch,
  accessRef,
  deviceAtEpoch,
  credentialRef,
  ownerInviteRef,
  datasetRef,
  deviceRef,
  ownerActorId,
  publicCleanupDeviceRef,
  publicCleanupDevicesCollection,
  devicesCollection,
  firestoreDatasetCollections,
  toPortableTeamDataset,
  type FirestoreJoinedDeviceRecord,
  type FirestorePrivateCredentialRecord,
  type FirestoreTeamDatasetRecord,
} from './firestoreDatasetContext';
import type { FirebaseRemoteSyncConfig } from './remoteSyncFirebaseConfig';

export interface FirebaseOperatorSession {
  uid: string;
  displayName?: string;
  email?: string;
}

export interface FirebaseJoinCredentialMetadata {
  credentialId: string;
  createdAt: number;
  expiresAt?: number;
  revokedAt?: number;
}

export interface FirebaseUtilitiesBackend {
  versions: FirestoreDatasetVersions;
  operator: DatasetOperatorClient;
  ownerAccess: {
    disconnectEveryone: FirebaseAuthenticatedAccess['disconnectEveryone'];
    actorId: string;
    client: ReturnType<typeof createOwnerMaintenanceClient>;
    list(datasetId: string): Promise<Map<string, { expiresAt?: number }>>;
    set(datasetId: string, deviceId: string, enabled: boolean, expiresAt?: number): Promise<void>;
  };
  getCurrentSession(): FirebaseOperatorSession | null;
  observeSession(listener: (session: FirebaseOperatorSession | null) => void): () => void;
  signInWithGoogle(): Promise<FirebaseOperatorSession>;
  signInWithEmailPassword(email: string, password: string): Promise<FirebaseOperatorSession>;
  createEmulatorOperator(email: string, password: string): Promise<FirebaseOperatorSession>;
  signOut(): Promise<void>;
  listOwnedDatasets(): Promise<TeamDataset[]>;
  getOwnedDataset(datasetId: string): Promise<TeamDataset>;
  listJoinedDevices(datasetId: string): Promise<JoinedDeviceIdentity[]>;
  listJoinCredentialMetadata(datasetId: string): Promise<FirebaseJoinCredentialMetadata[]>;
  getOwnerInvite(
    datasetId: string
  ): Promise<{ credential: DatasetJoinCredential; recommendedEventKeys: string[] } | null>;
}

export function createFirebaseUtilitiesBackend(
  config: FirebaseRemoteSyncConfig
): FirebaseUtilitiesBackend {
  const appName = config.appName ?? `maneuver-remote-sync-operator-${config.firebase.projectId}`;
  const normalizedConfig = { ...config, appName };
  const operator = createFirebaseDatasetOperatorClient(normalizedConfig);
  const app = getApp(appName);
  const auth = getAuth(app);
  const firestore = getFirestore(app);

  return {
    operator,
    versions: new FirestoreDatasetVersions(firestore),
    ownerAccess: {
      actorId: ownerActorId,
      disconnectEveryone: (id, name) =>
        new FirebaseAuthenticatedAccess(auth, firestore).disconnectEveryone(id, name),
      client: createOwnerMaintenanceClient(normalizedConfig),
      async list(datasetId) {
        await assertDatasetOwner(auth, firestore, datasetId, 'Viewing permissions');
        const epoch = accessEpoch(await getDoc(accessRef(firestore, datasetId)));
        const grants = await getDocs(publicCleanupDevicesCollection(firestore, datasetId));
        return new Map(
          grants.docs.flatMap(snapshot => {
            if ((snapshot.get('accessEpoch') ?? 0) !== epoch) return [];
            const { revokedAt, expiresAt } = snapshot.data();
            return revokedAt !== undefined || (expiresAt !== undefined && expiresAt <= Date.now())
              ? []
              : [[snapshot.id, { expiresAt }] as const];
          })
        );
      },
      async set(datasetId, deviceId, enabled, expiresAt) {
        await assertDatasetOwner(auth, firestore, datasetId, 'Changing permissions');
        await runTransaction(firestore, async transaction => {
          const device = await transaction.get(deviceRef(firestore, datasetId, deviceId));
          const epoch = accessEpoch(await transaction.get(accessRef(firestore, datasetId)));
          if (!device.exists() || deviceAtEpoch(device, epoch).revokedAt !== undefined)
            throw new Error('This device is no longer connected.');
          transaction.set(publicCleanupDeviceRef(firestore, datasetId, deviceId), {
            deviceId,
            ownerManaged: true,
            ...(epoch ? { accessEpoch: epoch } : {}),
            ...(enabled
              ? expiresAt === undefined
                ? {}
                : { expiresAt }
              : { revokedAt: Date.now() }),
          });
        });
      },
    },
    getCurrentSession: () => toOperatorSession(auth.currentUser),
    observeSession: listener =>
      onAuthStateChanged(auth, user => {
        listener(toOperatorSession(user));
      }),
    signInWithGoogle: async () =>
      toRequiredOperatorSession((await signInWithPopup(auth, new GoogleAuthProvider())).user),
    signInWithEmailPassword: async (email, password) => {
      if (!config.authEmulator) {
        throw new Error('Use Google to sign in to your team’s database.');
      }
      return toRequiredOperatorSession(
        (await signInWithEmailAndPassword(auth, email, password)).user
      );
    },
    createEmulatorOperator: async (email, password) => {
      if (!config.authEmulator) {
        throw new Error('Operator account creation is available only with the Auth emulator.');
      }

      return toRequiredOperatorSession(
        (await createUserWithEmailAndPassword(auth, email, password)).user
      );
    },
    signOut: () => signOut(auth),
    listOwnedDatasets: async () => {
      const user = await requireOperatorUser(auth, 'Listing owned datasets');
      const snapshot = await getDocs(
        query(
          collection(firestore, firestoreDatasetCollections.datasets),
          where('ownerUid', '==', user.uid)
        )
      );

      return snapshot.docs
        .filter(document => !document.get('importPending'))
        .map(document => toPortableTeamDataset(document.data() as FirestoreTeamDatasetRecord))
        .sort((left, right) => right.createdAt - left.createdAt);
    },
    getOwnedDataset: async datasetId => {
      const user = await requireOperatorUser(auth, 'Opening a Team dataset');
      const snapshot = await getDoc(datasetRef(firestore, datasetId));
      if (!snapshot.exists()) throw new Error(`Team dataset not found: ${datasetId}`);
      const stored = snapshot.data() as FirestoreTeamDatasetRecord;
      if (stored.importPending) throw new Error('This team space is still importing.');
      if (stored.ownerUid !== user.uid) {
        throw new Error(`Opening dataset ${datasetId} requires its owner session.`);
      }
      return toPortableTeamDataset(stored);
    },
    listJoinedDevices: async datasetId => {
      await assertDatasetOwner(auth, firestore, datasetId, 'Listing joined devices');
      const epoch = accessEpoch(await getDoc(accessRef(firestore, datasetId)));
      const snapshot = await getDocs(devicesCollection(firestore, datasetId));
      return snapshot.docs
        .map(document => toJoinedDevice(deviceAtEpoch(document, epoch)))
        .sort((left, right) => left.displayName.localeCompare(right.displayName));
    },
    getOwnerInvite: async datasetId => {
      await assertDatasetOwner(auth, firestore, datasetId, 'Opening a scout invite');
      return runTransaction(firestore, async transaction => {
        const invite = (await transaction.get(ownerInviteRef(firestore, datasetId))).data();
        if (!invite) return null;
        const { credentialId, secret, eventKeys } = invite;
        const epoch = accessEpoch(await transaction.get(accessRef(firestore, datasetId)));
        const record = (
          await transaction.get(credentialRef(firestore, datasetId, credentialId))
        ).data();
        if (
          !record ||
          record.credentialKind !== 'join' ||
          (record.accessEpoch ?? 0) !== epoch ||
          record.revokedAt !== undefined ||
          (record.expiresAt !== undefined && record.expiresAt <= Date.now()) ||
          record.secretHash !== (await hashFirebaseCredentialSecret(secret))
        )
          return null;
        return {
          credential: {
            datasetId,
            credentialKind: 'join',
            credentialId,
            secret,
            createdAt: record.createdAt,
          },
          recommendedEventKeys: eventKeys,
        };
      });
    },
    listJoinCredentialMetadata: async datasetId => {
      await assertDatasetOwner(auth, firestore, datasetId, 'Reading join credential metadata');
      const epoch = accessEpoch(await getDoc(accessRef(firestore, datasetId)));
      const snapshot = await getDocs(credentialsCollection(firestore, datasetId));
      return snapshot.docs
        .map(document => document.data() as FirestorePrivateCredentialRecord)
        .filter(record => record.credentialKind === 'join' && (record.accessEpoch ?? 0) === epoch)
        .map(record => ({
          credentialId: record.credentialId,
          createdAt: record.createdAt,
          ...(record.expiresAt === undefined ? {} : { expiresAt: record.expiresAt }),
          ...(record.revokedAt === undefined ? {} : { revokedAt: record.revokedAt }),
        }))
        .sort((left, right) => right.createdAt - left.createdAt);
    },
  };
}

async function requireOperatorUser(
  auth: ReturnType<typeof getAuth>,
  operation: string
): Promise<User> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user || user.isAnonymous) {
    throw new Error(`${operation} requires a Firebase operator session.`);
  }
  return user;
}

async function assertDatasetOwner(
  auth: ReturnType<typeof getAuth>,
  firestore: ReturnType<typeof getFirestore>,
  datasetId: string,
  operation: string
): Promise<void> {
  const user = await requireOperatorUser(auth, operation);
  const snapshot = await getDoc(datasetRef(firestore, datasetId));
  if (!snapshot.exists() || (snapshot.data() as FirestoreTeamDatasetRecord).ownerUid !== user.uid) {
    throw new Error(`${operation} requires ownership of dataset ${datasetId}.`);
  }
}

function toJoinedDevice(stored: FirestoreJoinedDeviceRecord): JoinedDeviceIdentity {
  return {
    datasetId: stored.datasetId,
    deviceId: stored.deviceId,
    displayName: stored.displayName,
    joinedAt: stored.joinedAt,
    ...(stored.revokedAt === undefined ? {} : { revokedAt: stored.revokedAt }),
  };
}

function toOperatorSession(user: User | null): FirebaseOperatorSession | null {
  if (!user || user.isAnonymous) return null;

  return {
    uid: user.uid,
    ...(user.displayName ? { displayName: user.displayName } : {}),
    ...(user.email ? { email: user.email } : {}),
  };
}

function toRequiredOperatorSession(user: User): FirebaseOperatorSession {
  const session = toOperatorSession(user);
  if (!session) throw new Error('Firebase did not establish a non-anonymous operator session.');

  return session;
}
