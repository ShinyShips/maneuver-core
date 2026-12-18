import { signInAnonymously, type Auth, type User } from 'firebase/auth';
import {
  deleteDoc,
  getDoc,
  runTransaction,
  setDoc,
  Timestamp,
  writeBatch,
  type DocumentReference,
  type Firestore,
} from 'firebase/firestore';
import type {
  CleanupAuthorityGrant,
  CreateCleanupCredentialInput,
  CreateDatasetInput,
  CreateJoinCredentialInput,
  DatasetCleanupCredential,
  DatasetJoinCredential,
  DeprovisionCleanupAuthorityInput,
  JoinDatasetInput,
  JoinedDeviceIdentity,
  ProvisionCleanupAuthorityInput,
  RotateJoinCredentialInput,
  TeamDataset,
} from '../types';
import type { CleanupCapabilityProjection } from '../datasetOverview';
import { RemoteSyncDeviceNotJoinedError, RemoteSyncDeviceRevokedError } from '../remoteSyncErrors';
import {
  cleanupAuthorityClaimRef,
  cleanupCredentialRef,
  cleanupProofRef,
  credentialRef,
  cursorRef,
  datasetRef,
  deviceRef,
  joinProofRef,
  membershipRef,
  operatorRef,
  publicCleanupDeviceRef,
  type FirestoreCleanupAuthorityClaimRecord,
  type FirestoreDatasetMembershipRecord,
  type FirestoreDatasetOperatorRecord,
  type FirestoreJoinedDeviceRecord,
  type FirestorePrivateCredentialRecord,
  type FirestoreTeamDatasetRecord,
  type FirestoreTransientCredentialProof,
} from './firestoreDatasetContext';
import {
  createFirebaseCredentialSecret,
  hashFirebaseCredentialSecret,
} from './firebaseCredentialSecurity';

const TRANSIENT_PROOF_LIFETIME_MS = 5 * 60 * 1000;
const TRANSIENT_PROOF_DELETE_ATTEMPTS = 3;

export class FirebaseAuthenticatedAccess {
  constructor(
    private readonly auth: Auth,
    private readonly firestore: Firestore
  ) {}

  async createDataset(input: CreateDatasetInput): Promise<TeamDataset> {
    const operator = await this.requireNonAnonymousUser('Dataset creation');
    const dataset: TeamDataset = {
      datasetId: crypto.randomUUID(),
      displayName: input.displayName,
      createdAt: Date.now(),
      createdByDeviceId: input.operatorDeviceId,
      ...(input.teamNumber === undefined ? {} : { teamNumber: input.teamNumber }),
      ...(input.season === undefined ? {} : { season: input.season }),
    };
    const storedDataset: FirestoreTeamDatasetRecord = {
      ...dataset,
      ownerUid: operator.uid,
    };
    const operatorRecord: FirestoreDatasetOperatorRecord = {
      datasetId: dataset.datasetId,
      uid: operator.uid,
      role: 'owner',
      createdAt: dataset.createdAt,
    };
    const batch = writeBatch(this.firestore);
    batch.set(datasetRef(this.firestore, dataset.datasetId), storedDataset);
    batch.set(operatorRef(this.firestore, dataset.datasetId, operator.uid), operatorRecord);
    batch.set(cursorRef(this.firestore, dataset.datasetId), { currentCursor: 0 });
    await batch.commit();

    return dataset;
  }

  async createJoinCredential(input: CreateJoinCredentialInput): Promise<DatasetJoinCredential> {
    const operator = await this.requireDatasetOperator(input.datasetId, 'Join credential creation');

    return this.createCredential('join', input, operator);
  }

  async assertDatasetOperator(datasetId: string, operation: string): Promise<void> {
    await this.requireDatasetOperator(datasetId, operation);
  }

  async rotateJoinCredential(input: RotateJoinCredentialInput): Promise<DatasetJoinCredential> {
    const operator = await this.requireDatasetOperator(input.datasetId, 'Join credential rotation');
    const createdAt = Date.now();
    const secret = createFirebaseCredentialSecret();
    const replacement: DatasetJoinCredential = {
      datasetId: input.datasetId,
      credentialId: crypto.randomUUID(),
      credentialKind: 'join',
      secret,
      createdAt,
      ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }),
    };
    const replacementRecord = await createPrivateCredentialRecord(replacement, operator.uid);

    await runTransaction(this.firestore, async transaction => {
      const previousReference = credentialRef(
        this.firestore,
        input.datasetId,
        input.previousCredentialId
      );
      const previousSnapshot = await transaction.get(previousReference);
      if (!previousSnapshot.exists() || previousSnapshot.data()?.credentialKind !== 'join') {
        throw new Error('Previous join credential not found.');
      }
      transaction.set(previousReference, {
        ...(previousSnapshot.data() as FirestorePrivateCredentialRecord),
        revokedAt: createdAt,
      });
      transaction.set(
        credentialRef(this.firestore, input.datasetId, replacement.credentialId),
        replacementRecord
      );
    });

    return replacement;
  }

  async createCleanupCredential(
    input: CreateCleanupCredentialInput
  ): Promise<DatasetCleanupCredential> {
    const operator = await this.requireDatasetOperator(
      input.datasetId,
      'Cleanup credential creation'
    );

    return this.createCredential('cleanup', input, operator);
  }

  async joinDataset(input: JoinDatasetInput): Promise<JoinedDeviceIdentity> {
    const user = await this.requireAnonymousAdmissionUser();
    const datasetId = input.datasetId;
    const existingMembership = await getDoc(membershipRef(this.firestore, datasetId, user.uid));
    if (existingMembership.exists()) {
      const membership = existingMembership.data() as FirestoreDatasetMembershipRecord;
      const previousDeviceSnapshot = await getDoc(
        deviceRef(this.firestore, datasetId, membership.deviceId)
      );
      const previousDevice = previousDeviceSnapshot.data() as
        | FirestoreJoinedDeviceRecord
        | undefined;
      if (membership.deviceId === input.deviceId) {
        if (previousDevice?.revokedAt !== undefined) {
          throw new RemoteSyncDeviceRevokedError(datasetId, input.deviceId);
        }

        return this.readJoinedDevice(datasetId, input.deviceId, user.uid);
      }
      if (previousDevice && previousDevice.revokedAt === undefined) {
        throw new Error('The authenticated scout session is already joined as another device.');
      }
    }

    const joinedAt = Date.now();
    const proof: FirestoreTransientCredentialProof = {
      datasetId,
      uid: user.uid,
      deviceId: input.deviceId,
      credentialId: input.credentialId,
      credentialSecret: input.credentialSecret,
      createdAt: joinedAt,
      expiresAt: Timestamp.fromMillis(joinedAt + TRANSIENT_PROOF_LIFETIME_MS),
    };
    const membership: FirestoreDatasetMembershipRecord = {
      datasetId,
      uid: user.uid,
      deviceId: input.deviceId,
      joinedAt,
    };
    const device: FirestoreJoinedDeviceRecord = {
      datasetId,
      deviceId: input.deviceId,
      displayName: input.deviceDisplayName,
      joinedAt,
      authUid: user.uid,
    };
    const proofReference = joinProofRef(this.firestore, datasetId, user.uid);
    try {
      await withTransientCredentialProof(proofReference, proof, async () => {
        const batch = writeBatch(this.firestore);
        batch.set(membershipRef(this.firestore, datasetId, user.uid), membership);
        batch.set(deviceRef(this.firestore, datasetId, input.deviceId), device);
        await batch.commit();
      });
    } catch (error) {
      if (isPermissionDenied(error)) {
        // Firestore Rules intentionally keep private credential records unreadable, so clients
        // receive one non-enumerating admission error for invalid, expired, and revoked secrets.
        throw new Error(
          'Dataset join credential was rejected. It may be invalid, expired, or revoked.'
        );
      }
      throw error;
    }

    return toJoinedIdentity(device);
  }

  async resumeJoinedDataset(datasetId: string, deviceId: string): Promise<JoinedDeviceIdentity> {
    const user = await this.requireCurrentUser('Remote sync resume');

    return this.readJoinedDevice(datasetId, deviceId, user.uid);
  }

  async provisionCleanupAuthority(
    input: ProvisionCleanupAuthorityInput
  ): Promise<CleanupAuthorityGrant> {
    const user = await this.requireCurrentUser('Cleanup authority provisioning');
    const provisionedAt = Date.now();
    const proof: FirestoreTransientCredentialProof = {
      datasetId: input.datasetId,
      uid: user.uid,
      deviceId: input.deviceId,
      credentialId: input.credentialId,
      credentialSecret: input.credentialSecret,
      createdAt: provisionedAt,
      expiresAt: Timestamp.fromMillis(provisionedAt + TRANSIENT_PROOF_LIFETIME_MS),
    };
    const claim: FirestoreCleanupAuthorityClaimRecord = {
      datasetId: input.datasetId,
      uid: user.uid,
      deviceId: input.deviceId,
      credentialId: input.credentialId,
      provisionedAt,
      ...(input.credentialExpiresAt === undefined ? {} : { expiresAt: input.credentialExpiresAt }),
    };
    const capability: CleanupCapabilityProjection = {
      deviceId: input.deviceId,
      ...(input.credentialExpiresAt === undefined ? {} : { expiresAt: input.credentialExpiresAt }),
    };
    const proofReference = cleanupProofRef(this.firestore, input.datasetId, user.uid);
    await withTransientCredentialProof(proofReference, proof, async () => {
      const batch = writeBatch(this.firestore);
      batch.set(cleanupAuthorityClaimRef(this.firestore, input.datasetId, input.deviceId), claim);
      batch.set(
        publicCleanupDeviceRef(this.firestore, input.datasetId, input.deviceId),
        capability
      );
      await batch.commit();
    });

    return {
      datasetId: input.datasetId,
      deviceId: input.deviceId,
      credentialId: input.credentialId,
      provisionedAt,
      ...(input.credentialExpiresAt === undefined ? {} : { expiresAt: input.credentialExpiresAt }),
    };
  }

  async deprovisionCleanupAuthority(input: DeprovisionCleanupAuthorityInput): Promise<void> {
    await this.requireCurrentUser('Cleanup authority deprovisioning');
    const batch = writeBatch(this.firestore);
    batch.delete(cleanupAuthorityClaimRef(this.firestore, input.datasetId, input.deviceId));
    batch.delete(publicCleanupDeviceRef(this.firestore, input.datasetId, input.deviceId));
    await batch.commit();
  }

  private async createCredential(
    credentialKind: 'join',
    input: CreateJoinCredentialInput,
    operator: User
  ): Promise<DatasetJoinCredential>;
  private async createCredential(
    credentialKind: 'cleanup',
    input: CreateCleanupCredentialInput,
    operator: User
  ): Promise<DatasetCleanupCredential>;
  private async createCredential(
    credentialKind: 'join' | 'cleanup',
    input: CreateJoinCredentialInput | CreateCleanupCredentialInput,
    operator: User
  ): Promise<DatasetJoinCredential | DatasetCleanupCredential> {
    const credential = {
      datasetId: input.datasetId,
      credentialId: crypto.randomUUID(),
      credentialKind,
      secret: createFirebaseCredentialSecret(),
      createdAt: Date.now(),
      ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }),
    } as DatasetJoinCredential | DatasetCleanupCredential;
    const record = await createPrivateCredentialRecord(credential, operator.uid);
    const reference =
      credentialKind === 'join'
        ? credentialRef(this.firestore, input.datasetId, credential.credentialId)
        : cleanupCredentialRef(this.firestore, input.datasetId, credential.credentialId);
    const batch = writeBatch(this.firestore);
    batch.set(reference, record);
    await batch.commit();

    return credential;
  }

  private async requireAnonymousAdmissionUser(): Promise<User> {
    await this.auth.authStateReady();
    const user = this.auth.currentUser ?? (await signInAnonymously(this.auth)).user;
    if (!user.isAnonymous) {
      throw new Error('Scout admission requires an anonymous Firebase Auth session.');
    }
    await user.getIdToken();

    return user;
  }

  private async requireCurrentUser(operation: string): Promise<User> {
    await this.auth.authStateReady();
    const user = this.auth.currentUser;
    if (!user) throw new Error(`${operation} requires Firebase authentication.`);
    // Awaiting a token also waits for the SDK's Firestore credential bridge.
    // This avoids a first-write race where Auth has a current user but Rules
    // still observes request.auth as null.
    await user.getIdToken();

    return user;
  }

  private async requireNonAnonymousUser(operation: string): Promise<User> {
    const user = await this.requireCurrentUser(operation);
    if (user.isAnonymous) {
      throw new Error(`${operation} requires a non-anonymous Firebase operator.`);
    }

    return user;
  }

  private async requireDatasetOperator(datasetId: string, operation: string): Promise<User> {
    const user = await this.requireNonAnonymousUser(operation);
    const operator = await getDoc(operatorRef(this.firestore, datasetId, user.uid));
    if (!operator.exists()) {
      throw new Error(`${operation} requires ownership of dataset ${datasetId}.`);
    }

    return user;
  }

  private async readJoinedDevice(
    datasetId: string,
    deviceId: string,
    uid: string
  ): Promise<JoinedDeviceIdentity> {
    const [membershipSnapshot, deviceSnapshot] = await Promise.all([
      getDoc(membershipRef(this.firestore, datasetId, uid)),
      getDoc(deviceRef(this.firestore, datasetId, deviceId)),
    ]);
    const membership = membershipSnapshot.data() as FirestoreDatasetMembershipRecord | undefined;
    if (!membership || membership.deviceId !== deviceId || !deviceSnapshot.exists()) {
      throw new RemoteSyncDeviceNotJoinedError(datasetId, deviceId);
    }
    const device = deviceSnapshot.data() as FirestoreJoinedDeviceRecord;
    if (device.revokedAt !== undefined) {
      throw new RemoteSyncDeviceRevokedError(datasetId, deviceId);
    }

    return toJoinedIdentity(device);
  }
}

async function withTransientCredentialProof(
  reference: DocumentReference,
  proof: FirestoreTransientCredentialProof,
  commit: () => Promise<void>
): Promise<void> {
  await setDoc(reference, proof);
  try {
    await commit();
  } finally {
    await bestEffortDeleteTransientProof(reference);
  }
}

async function bestEffortDeleteTransientProof(
  reference: Parameters<typeof deleteDoc>[0]
): Promise<void> {
  for (let attempt = 0; attempt < TRANSIENT_PROOF_DELETE_ATTEMPTS; attempt += 1) {
    try {
      await deleteDoc(reference);
      return;
    } catch {
      // A short expiresAt is always written so a configured Firestore TTL policy
      // can remove a proof stranded by a lost connection after admission.
    }
  }
}

export function isPermissionDenied(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    error.code.endsWith('permission-denied')
  );
}

async function createPrivateCredentialRecord(
  credential: DatasetJoinCredential | DatasetCleanupCredential,
  operatorUid: string
): Promise<FirestorePrivateCredentialRecord> {
  return {
    datasetId: credential.datasetId,
    credentialId: credential.credentialId,
    credentialKind: credential.credentialKind,
    secretHash: await hashFirebaseCredentialSecret(credential.secret),
    createdAt: credential.createdAt,
    createdByUid: operatorUid,
    ...(credential.expiresAt === undefined ? {} : { expiresAt: credential.expiresAt }),
    ...(credential.revokedAt === undefined ? {} : { revokedAt: credential.revokedAt }),
  };
}

function toJoinedIdentity(device: FirestoreJoinedDeviceRecord): JoinedDeviceIdentity {
  return {
    datasetId: device.datasetId,
    deviceId: device.deviceId,
    displayName: device.displayName,
    joinedAt: device.joinedAt,
    ...(device.revokedAt === undefined ? {} : { revokedAt: device.revokedAt }),
  };
}
