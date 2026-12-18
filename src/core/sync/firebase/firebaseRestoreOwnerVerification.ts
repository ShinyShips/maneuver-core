declare const verifiedFirebaseRestoreOwnerUid: unique symbol;

export type VerifiedFirebaseRestoreOwnerUid = string & {
  readonly [verifiedFirebaseRestoreOwnerUid]: true;
};

export interface FirebaseRestoreOwnerUserRecord {
  uid: string;
  disabled: boolean;
  email?: string;
  phoneNumber?: string;
  providerData: ReadonlyArray<{
    providerId: string;
  }>;
}

export interface FirebaseRestoreOwnerAuthLookup {
  getUser(uid: string): Promise<FirebaseRestoreOwnerUserRecord>;
}

/** Verifies the optional absent-dataset restore owner without returning or logging user PII. */
export async function verifyFirebaseRestoreOwnerUid(
  auth: FirebaseRestoreOwnerAuthLookup,
  restoreOwnerUid: string | undefined
): Promise<VerifiedFirebaseRestoreOwnerUid | undefined> {
  if (restoreOwnerUid === undefined) {
    return undefined;
  }

  let user: FirebaseRestoreOwnerUserRecord;
  try {
    user = await auth.getUser(restoreOwnerUid);
  } catch (error) {
    if (isFirebaseUserNotFoundError(error)) {
      throw new Error('Configured Firebase restore owner does not exist.');
    }
    throw new Error('Configured Firebase restore owner could not be verified.');
  }

  if (user.uid !== restoreOwnerUid) {
    throw new Error('Configured Firebase restore owner could not be verified.');
  }
  if (user.disabled) {
    throw new Error('Configured Firebase restore owner is disabled.');
  }
  if (!hasStableNonAnonymousIdentity(user)) {
    throw new Error(
      'Configured Firebase restore owner must have a stable non-anonymous sign-in identity.'
    );
  }

  return restoreOwnerUid as VerifiedFirebaseRestoreOwnerUid;
}

function hasStableNonAnonymousIdentity(user: FirebaseRestoreOwnerUserRecord): boolean {
  return (
    isNonEmptyString(user.email) ||
    isNonEmptyString(user.phoneNumber) ||
    (Array.isArray(user.providerData) &&
      user.providerData.some(
        provider =>
          isNonEmptyString(provider?.providerId) &&
          provider.providerId.toLowerCase() !== 'anonymous'
      ))
  );
}

function isFirebaseUserNotFoundError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'auth/user-not-found'
  );
}

function isNonEmptyString(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}
