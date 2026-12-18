import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { matchScoutingPayload } from './remote-sync-document-fixtures.mjs';

const vite = await createServer({
  appType: 'custom', configFile: false, logLevel: 'error', root: process.cwd(),
  optimizeDeps: { noDiscovery: true }, server: { hmr: false, middlewareMode: true },
});
try {
  const { assertCanonicalDocumentPayload } = await vite.ssrLoadModule('/src/core/sync/canonicalDocumentValidation.ts');
  const { decodePortableDatasetSnapshot } = await vite.ssrLoadModule('/src/core/sync/portableDatasetSnapshot.ts');
  const { createCanonicalCleanupPlan } = await vite.ssrLoadModule('/src/core/sync/canonicalDocumentCleanup.ts');
  const { createInMemoryRemoteSyncAdapter } = await vite.ssrLoadModule('/src/core/sync/testing/inMemoryRemoteSyncAdapter.ts');
  const adapter = createInMemoryRemoteSyncAdapter();
  const dataset = await adapter.createDataset({ displayName: 'Payload validation', operatorDeviceId: 'operator' });
  const credential = await adapter.createJoinCredential({ datasetId: dataset.datasetId, operatorDeviceId: 'operator' });
  await adapter.joinDataset({ datasetId: dataset.datasetId, credentialId: credential.credentialId,
    credentialSecret: credential.secret, deviceId: 'scout', deviceDisplayName: 'Contract Scout' });
  const match = {
    documentId: 'practice', documentType: 'match-scouting-entry', scopeKey: '2026miket', tombstone: false,
    payload: matchScoutingPayload('practice', { matchNumber: 0, matchKey: '', scoutName: '',
      gameData: { seasonExtension: { options: [true, 2, null] } } }),
  };
  const pit = {
    documentId: '2026miket:3314', documentType: 'pit-scouting-entry', scopeKey: '2026miket', tombstone: false,
    payload: { id: 'random-local-id', teamNumber: 3314, eventKey: '2026MIKET', scoutName: '', timestamp: 0, gameData: {} },
  };
  const profile = {
    documentId: 'alice', documentType: 'scout-profile', tombstone: false,
    payload: { scout: { name: ' ＡＬＩＣＥ ', stakes: -1, stakesFromPredictions: 0, totalPredictions: 0,
      correctPredictions: 0, currentStreak: 0, longestStreak: 0, detailedCommentsCount: 0, createdAt: 0, lastUpdated: 1 },
      predictions: [], achievements: [] },
  };
  for (const candidate of [match, pit, profile]) assert.doesNotThrow(() => assertCanonicalDocumentPayload(candidate));
  // Raw provider writes can contain non-JSON values even though ordinary admission
  // rejects them. Cleanup must publish a usable deletion, not copy that poison.
  const poisoned = { ...match, datasetId: dataset.datasetId, revision: 1,
    updatedAt: 1, updatedByDeviceId: 'scout',
    payload: { ...match.payload, gameData: { invalidNumber: Number.NaN } } };
  assert.throws(() => assertCanonicalDocumentPayload(poisoned), /finite JSON/);
  const cleaned = createCanonicalCleanupPlan({ datasetId: dataset.datasetId,
    candidates: [{ target: { documentId: poisoned.documentId, documentType: poisoned.documentType },
      document: poisoned }], currentCursor: 1, eventId: 'poison-cleanup', occurredAt: 2,
    actorDeviceId: 'cleanup-device', actorDisplayName: 'Cleanup device' });
  assert.equal(cleaned.cleanedDocuments[0].payload, null,
    'Cleanup discards obsolete payloads so non-JSON historic records cannot poison the tombstone');
  assert.doesNotThrow(() => assertCanonicalDocumentPayload(cleaned.changes[0].document));
  assert.doesNotThrow(() => decodePortableDatasetSnapshot({ protocolVersion: 1,
    snapshotId: 'cleaned-poison', snapshotLabel: 'Cleaned poison', createdAt: 2,
    createdBy: { actorDeviceId: 'operator', actorDisplayName: 'Operator' }, dataset,
    cursor: cleaned.cursor, documents: cleaned.cleanedDocuments }),
  'a cleaned malformed record remains portable');
  for (const candidate of [match, pit, profile]) {
    assert.doesNotThrow(() => assertCanonicalDocumentPayload({ ...candidate, tombstone: true, payload: null }),
      'a malformed historic payload cannot prevent identity-based Cleanup');
    assert.doesNotThrow(() => decodePortableDatasetSnapshot({
      protocolVersion: 1, snapshotId: 'historic-deletion', snapshotLabel: 'Historic deletion', createdAt: 1,
      createdBy: { actorDeviceId: 'operator', actorDisplayName: 'Operator' }, dataset, cursor: 1,
      documents: [{ ...candidate, tombstone: true, payload: null,
        datasetId: dataset.datasetId, revision: 1, updatedAt: 1, updatedByDeviceId: 'scout' }],
    }), 'portable recovery retains historic tombstones without dereferencing obsolete payloads');
  }
  await adapter.pushDocuments({ datasetId: dataset.datasetId, deviceId: 'scout', documents: [match, pit, profile] });
  const cursor = (await adapter.getDatasetHealth(dataset.datasetId)).currentCursor;
  assert.equal(cursor, 3, 'valid core shapes, practice match 0, and opaque season data are admitted');

  const invalid = [
    { ...match, payload: {} },
    { ...match, payload: { ...match.payload, id: 'another-entry' } },
    { ...match, payload: { ...match.payload, matchNumber: '1' } },
    { ...match, payload: { ...match.payload, gameData: null } },
    { ...match, payload: { ...match.payload, isCorrected: 'true' } },
    { ...pit, payload: { ...pit.payload, teamNumber: 1 } },
    { ...profile, payload: { ...profile.payload, scout: {} } },
    { ...profile, payload: { ...profile.payload, predictions: {} } },
    { ...profile, payload: { ...profile.payload, achievements: [{ id: 'bad', scoutName: 'Alice', unlockedAt: 1 }] } },
    { ...profile, payload: { ...profile.payload, predictions: [{ id: 'foreign', scoutName: 'Bob', eventKey: '2026miket',
      matchNumber: 1, predictedWinner: 'red', timestamp: 1, verified: false }] } },
  ];
  for (const candidate of invalid) {
    assert.throws(() => decodePortableDatasetSnapshot({
      protocolVersion: 1, snapshotId: 'invalid', snapshotLabel: 'Untrusted', createdAt: 1,
      createdBy: { actorDeviceId: 'operator', actorDisplayName: 'Operator' }, dataset, cursor: 1,
      documents: [{ ...candidate, datasetId: dataset.datasetId, revision: 1, updatedAt: 1, updatedByDeviceId: 'scout' }],
    }), /Canonical document payload is invalid/);
    await assert.rejects(adapter.pushDocuments({ datasetId: dataset.datasetId, deviceId: 'scout', documents: [candidate] }),
      /Canonical document payload is invalid/);
    await assert.rejects(adapter.submitRejoinRecoveryBatch({ datasetId: dataset.datasetId, deviceId: 'scout',
      revokedDeviceId: 'old-device', documents: [candidate] }), /Canonical document payload is invalid/);
  }
  assert.equal((await adapter.getDatasetHealth(dataset.datasetId)).currentCursor, cursor,
    'rejected payloads never advance canonical state');
  console.log('Canonical document payload validation contract passed.');
} finally {
  await vite.close();
}
