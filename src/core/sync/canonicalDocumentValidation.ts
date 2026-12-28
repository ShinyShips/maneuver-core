import { normalizeScoutProfileName } from './canonicalDocumentIdentity';
import type { CanonicalSyncDocument } from './types';

const MAX_DOCUMENT_ID_LENGTH = 512;
const MAX_SCOPE_KEY_LENGTH = 128;
const MAX_PROFILE_COLLECTION_ITEMS = 10_000;
const MAX_JSON_DEPTH = 64;
const MAX_JSON_NODES = 100_000;

type CanonicalDocumentPayloadEnvelope = Pick<
  CanonicalSyncDocument,
  'documentId' | 'documentType' | 'scopeKey' | 'tombstone' | 'payload'
>;

/**
 * Checks the parts of a shared record that the core app defines.
 * `gameData` only has to be valid JSON, because each yearly repo defines its own.
 */
export function assertCanonicalDocumentPayload(
  document: CanonicalDocumentPayloadEnvelope
): void {
  assertBoundedNonEmptyString(document.documentId, 'documentId', MAX_DOCUMENT_ID_LENGTH);
  if (
    document.documentType !== 'match-scouting-entry' &&
    document.documentType !== 'pit-scouting-entry' &&
    document.documentType !== 'scout-profile'
  ) {
    invalid('documentType is not supported');
  }
  if (document.scopeKey !== undefined) {
    assertBoundedNonEmptyString(document.scopeKey, 'scopeKey', MAX_SCOPE_KEY_LENGTH);
    if (document.scopeKey !== normalizeEventKey(document.scopeKey)) {
      invalid('scopeKey must be normalized');
    }
  }
  if (typeof document.tombstone !== 'boolean') invalid('tombstone must be boolean');
  assertJsonValue(document.payload);
  // A deletion only needs a valid ID, so a record with damaged contents can still be deleted.
  if (document.tombstone) return;
  if (!isRecord(document.payload)) invalid('payload must be an object');

  switch (document.documentType) {
    case 'match-scouting-entry':
      assertMatchScoutingPayload(document, document.payload);
      return;
    case 'pit-scouting-entry':
      assertPitScoutingPayload(document, document.payload);
      return;
    case 'scout-profile':
      assertScoutProfilePayload(document, document.payload);
      return;
  }
}

export function isCanonicalDocumentPayloadValid(
  document: CanonicalDocumentPayloadEnvelope
): boolean {
  try {
    assertCanonicalDocumentPayload(document);
    return true;
  } catch {
    return false;
  }
}

function assertMatchScoutingPayload(
  document: CanonicalDocumentPayloadEnvelope,
  payload: Record<string, unknown>
): void {
  const id = requiredString(payload, 'id', MAX_DOCUMENT_ID_LENGTH);
  const eventKey = normalizeEventKey(requiredString(payload, 'eventKey', MAX_SCOPE_KEY_LENGTH));
  if (id !== document.documentId) invalid('match payload id does not match documentId');
  if (document.scopeKey !== eventKey) invalid('match payload eventKey does not match scopeKey');
  finiteNumber(payload.teamNumber, 'match teamNumber');
  finiteNumber(payload.matchNumber, 'match matchNumber');
  stringValue(payload.matchKey, 'match matchKey');
  stringValue(payload.scoutName, 'match scoutName');
  if (payload.allianceColor !== 'red' && payload.allianceColor !== 'blue') {
    invalid('match allianceColor must be red or blue');
  }
  finiteNumber(payload.timestamp, 'match timestamp');
  if (!isRecord(payload.gameData)) invalid('match gameData must be an object');
  optionalString(payload.comments, 'match comments');
  optionalBoolean(payload.noShow, 'match noShow');
  optionalBoolean(payload.ignoreForStats, 'match ignoreForStats');
  optionalBoolean(payload.isCorrected, 'match isCorrected');
  optionalFiniteNumber(payload.correctionCount, 'match correctionCount');
  optionalFiniteNumber(payload.lastCorrectedAt, 'match lastCorrectedAt');
  optionalString(payload.lastCorrectedBy, 'match lastCorrectedBy');
  optionalString(payload.correctionNotes, 'match correctionNotes');
  optionalString(payload.originalScoutName, 'match originalScoutName');
}

function assertPitScoutingPayload(
  document: CanonicalDocumentPayloadEnvelope,
  payload: Record<string, unknown>
): void {
  requiredString(payload, 'id', MAX_DOCUMENT_ID_LENGTH);
  const teamNumber = positiveSafeInteger(payload.teamNumber, 'pit teamNumber');
  const eventKey = normalizeEventKey(requiredString(payload, 'eventKey', MAX_SCOPE_KEY_LENGTH));
  if (document.scopeKey !== eventKey) invalid('pit payload eventKey does not match scopeKey');
  if (document.documentId !== `${eventKey}:${teamNumber}`) {
    invalid('pit payload identity does not match documentId');
  }
  stringValue(payload.scoutName, 'pit scoutName');
  finiteNumber(payload.timestamp, 'pit timestamp');
  if (!isRecord(payload.gameData)) invalid('pit gameData must be an object');
  if (payload.robotPhoto !== undefined) {
    invalid('pit robotPhoto must be shared separately, not inside the report');
  }
  if (
    payload.robotPhotoId !== undefined &&
    !(typeof payload.robotPhotoId === 'string' && /^[0-9a-f]{64}$/.test(payload.robotPhotoId))
  ) {
    invalid('pit robotPhotoId must be a SHA-256 fingerprint');
  }
  optionalFiniteNumber(payload.weight, 'pit weight');
  optionalString(payload.drivetrain, 'pit drivetrain');
  optionalString(payload.programmingLanguage, 'pit programmingLanguage');
  optionalString(payload.notes, 'pit notes');
}

function assertScoutProfilePayload(
  document: CanonicalDocumentPayloadEnvelope,
  payload: Record<string, unknown>
): void {
  if (document.scopeKey !== undefined) invalid('Scout profiles cannot have scopeKey');
  if (!isRecord(payload.scout)) invalid('Scout profile scout must be an object');
  const scoutName = requiredString(payload.scout, 'name', 256);
  if (normalizeScoutProfileName(scoutName) !== document.documentId) {
    invalid('Scout profile name does not match documentId');
  }
  for (const field of [
    'stakes',
    'stakesFromPredictions',
    'totalPredictions',
    'correctPredictions',
    'currentStreak',
    'longestStreak',
    'detailedCommentsCount',
    'createdAt',
    'lastUpdated',
  ]) {
    finiteNumber(payload.scout[field], `Scout profile ${field}`);
  }
  if (!Array.isArray(payload.predictions)) invalid('Scout profile predictions must be an array');
  if (!Array.isArray(payload.achievements)) invalid('Scout profile achievements must be an array');
  if (
    payload.predictions.length > MAX_PROFILE_COLLECTION_ITEMS ||
    payload.achievements.length > MAX_PROFILE_COLLECTION_ITEMS
  ) {
    invalid('Scout profile collection is too large');
  }
  payload.predictions.forEach((prediction, index) =>
    assertPrediction(prediction, document.documentId, index)
  );
  payload.achievements.forEach((achievement, index) =>
    assertAchievement(achievement, document.documentId, index)
  );
}

function assertPrediction(value: unknown, profileId: string, index: number): void {
  if (!isRecord(value)) invalid(`prediction ${index} must be an object`);
  requiredString(value, 'id', 512);
  const scoutName = requiredString(value, 'scoutName', 256);
  if (normalizeScoutProfileName(scoutName) !== profileId) {
    invalid(`prediction ${index} belongs to another Scout`);
  }
  normalizeEventKey(requiredString(value, 'eventKey', MAX_SCOPE_KEY_LENGTH));
  finiteNumber(value.matchNumber, `prediction ${index} matchNumber`);
  if (value.predictedWinner !== 'red' && value.predictedWinner !== 'blue') {
    invalid(`prediction ${index} predictedWinner is invalid`);
  }
  if (
    value.actualWinner !== undefined &&
    value.actualWinner !== 'red' &&
    value.actualWinner !== 'blue' &&
    value.actualWinner !== 'tie'
  ) {
    invalid(`prediction ${index} actualWinner is invalid`);
  }
  if (value.matchKey !== undefined) requiredString(value, 'matchKey', 32);
  optionalBoolean(value.withdrawn, `prediction ${index} withdrawn`);
  optionalBoolean(value.isCorrect, `prediction ${index} isCorrect`);
  optionalFiniteNumber(value.pointsAwarded, `prediction ${index} pointsAwarded`);
  finiteNumber(value.timestamp, `prediction ${index} timestamp`);
  if (typeof value.verified !== 'boolean') invalid(`prediction ${index} verified is invalid`);
}

function assertAchievement(value: unknown, profileId: string, index: number): void {
  if (!isRecord(value)) invalid(`achievement ${index} must be an object`);
  requiredString(value, 'id', 512);
  requiredString(value, 'achievementId', 512);
  const scoutName = requiredString(value, 'scoutName', 256);
  if (normalizeScoutProfileName(scoutName) !== profileId) {
    invalid(`achievement ${index} belongs to another Scout`);
  }
  finiteNumber(value.unlockedAt, `achievement ${index} unlockedAt`);
  optionalFiniteNumber(value.progress, `achievement ${index} progress`);
}

function assertJsonValue(value: unknown): void {
  let remainingNodes = MAX_JSON_NODES;
  const visit = (child: unknown, depth: number, ancestors: Set<object>): void => {
    remainingNodes -= 1;
    if (remainingNodes < 0 || depth > MAX_JSON_DEPTH) invalid('payload JSON is too complex');
    if (
      child === null ||
      typeof child === 'string' ||
      typeof child === 'boolean' ||
      (typeof child === 'number' && Number.isFinite(child))
    ) {
      return;
    }
    if (typeof child !== 'object' || ancestors.has(child)) invalid('payload must be finite JSON');
    if (
      !Array.isArray(child) &&
      Object.getPrototypeOf(child) !== Object.prototype &&
      Object.getPrototypeOf(child) !== null
    ) {
      invalid('payload must contain plain JSON objects');
    }
    ancestors.add(child);
    const children = Array.isArray(child)
      ? child
      : Object.values(child as Record<string, unknown>);
    children.forEach(nested => visit(nested, depth + 1, ancestors));
    ancestors.delete(child);
  };
  visit(value, 0, new Set());
}

function requiredString(
  record: Record<string, unknown>,
  key: string,
  maximumLength: number
): string {
  const value = record[key];
  assertBoundedNonEmptyString(value, key, maximumLength);
  return value;
}

function assertBoundedNonEmptyString(
  value: unknown,
  label: string,
  maximumLength: number
): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maximumLength) {
    invalid(`${label} must be a bounded non-empty string`);
  }
}

function positiveSafeInteger(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || Number(value) <= 0) {
    invalid(`${label} must be a positive safe integer`);
  }
  return Number(value);
}

function finiteNumber(value: unknown, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    invalid(`${label} must be a finite number`);
  }
}

function optionalFiniteNumber(value: unknown, label: string): void {
  if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
    invalid(`${label} must be a finite number`);
  }
}

function optionalBoolean(value: unknown, label: string): void {
  if (value !== undefined && typeof value !== 'boolean') invalid(`${label} must be boolean`);
}

function optionalString(value: unknown, label: string): void {
  if (value !== undefined) stringValue(value, label);
}

function stringValue(value: unknown, label: string): void {
  if (typeof value !== 'string') invalid(`${label} must be a string`);
}

function normalizeEventKey(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!normalized) invalid('Event key must be non-empty');
  return normalized;
}

function invalid(reason: string): never {
  throw new Error(`Canonical document payload is invalid: ${reason}.`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
