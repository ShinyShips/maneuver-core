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
import { collection, getDoc, getDocs, getFirestore, query, where } from 'firebase/firestore';
import type { DatasetOperatorClient, JoinedDeviceIdentity, TeamDataset } from '../types';
import { createFirebaseDatasetOperatorClient } from './firebaseRemoteSyncAdapter';
import {
  credentialsCollection,
  datasetRef,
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
  operator: DatasetOperatorClient;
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
}

export function createFirebaseUtilitiesBackend(
  config: FirebaseRemoteSyncConfig
): FirebaseUtilitiesBackend {
  const appName =
    config.appName ?? `maneuver-remote-sync-operator-${config.firebase.projectId}`;
  const normalizedConfig = { ...config, appName };
  const operator = createFirebaseDatasetOperatorClient(normalizedConfig);
  const app = getApp(appName);
  const auth = getAuth(app);
  const firestore = getFirestore(app);

  return {
    operator,
    getCurrentSession: () => toOperatorSession(auth.currentUser),
    observeSession: listener =>
      onAuthStateChanged(auth, user => {
        listener(toOperatorSession(user));
      }),
    signInWithGoogle: async () =>
      toRequiredOperatorSession(
        (await signInWithPopup(auth, new GoogleAuthProvider())).user
      ),
    signInWithEmailPassword: async (email, password) =>
      toRequiredOperatorSession((await signInWithEmailAndPassword(auth, email, password)).user),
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
        .map(document => toPortableTeamDataset(document.data() as FirestoreTeamDatasetRecord))
        .sort((left, right) => right.createdAt - left.createdAt);
    },
    getOwnedDataset: async datasetId => {
      const user = await requireOperatorUser(auth, 'Opening a Team dataset');
      const snapshot = await getDoc(datasetRef(firestore, datasetId));
      if (!snapshot.exists()) throw new Error(`Team dataset not found: ${datasetId}`);
      const stored = snapshot.data() as FirestoreTeamDatasetRecord;
      if (stored.ownerUid !== user.uid) {
        throw new Error(`Opening dataset ${datasetId} requires its owner session.`);
      }
      return toPortableTeamDataset(stored);
    },
    listJoinedDevices: async datasetId => {
      await assertDatasetOwner(auth, firestore, datasetId, 'Listing joined devices');
      const snapshot = await getDocs(devicesCollection(firestore, datasetId));
      return snapshot.docs
        .map(document => toJoinedDevice(document.data() as FirestoreJoinedDeviceRecord))
        .sort((left, right) => left.displayName.localeCompare(right.displayName));
    },
    listJoinCredentialMetadata: async datasetId => {
      await assertDatasetOwner(auth, firestore, datasetId, 'Reading join credential metadata');
      const snapshot = await getDocs(credentialsCollection(firestore, datasetId));
      return snapshot.docs
        .map(document => document.data() as FirestorePrivateCredentialRecord)
        .filter(record => record.credentialKind === 'join')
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

async function requireOperatorUser(auth: ReturnType<typeof getAuth>, operation: string): Promise<User> {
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
