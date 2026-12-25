import { normalizeTransferredMatchPrediction } from '@/core/lib/normalizeTransferredMatchPrediction';
import { normalizeTransferredScoutAchievement } from '@/core/lib/normalizeTransferredScoutAchievement';
import { normalizeTransferredScoutProfile } from '@/core/lib/normalizeTransferredScoutProfile';
import { normalizeScoutProfileName } from '@/core/sync/canonicalDocumentIdentity';
import {
  reconcileScoutProfile,
  type ScoutProfileSyncPayload,
} from '@/core/sync/scoutProfileDocuments';
import { gamificationDB } from '@/game-template/gamification/database';

export interface TransferredScoutProfiles {
  scouts?: unknown[];
  predictions?: unknown[];
  achievements?: unknown[];
}

const isPresent = <T>(value: T | null): value is T => value !== null;

/** Merges a profile into the one on this device, using the same rules as Remote sync. */
function mergeProfile(local: ScoutProfileSyncPayload, incoming: ScoutProfileSyncPayload) {
  let { predictions } = incoming;
  for (;;) {
    const result = reconcileScoutProfile(local, { ...incoming, predictions });
    if (result.status !== 'manual-conflict') return result;
    if (result.conflict.kind !== 'prediction') throw new Error(result.conflict.message);

    // Two different predictions made at the same moment. Keep the one on this device.
    const { key } = result.conflict;
    predictions = predictions.filter(
      item => `${item.eventKey.trim().toLowerCase()}:${item.matchNumber}` !== key
    );
  }
}

/**
 * Adds scanned scout profiles to this device. An older copy never replaces newer totals,
 * predictions or achievements. Returns how many profiles were received.
 */
export async function importScoutProfiles(data: TransferredScoutProfiles): Promise<number> {
  const scouts = (data.scouts ?? []).map(normalizeTransferredScoutProfile).filter(isPresent);
  const predictions = (data.predictions ?? [])
    .map(normalizeTransferredMatchPrediction)
    .filter(isPresent);
  const achievements = (data.achievements ?? [])
    .map(normalizeTransferredScoutAchievement)
    .filter(isPresent);

  await gamificationDB.transaction(
    'rw',
    [gamificationDB.scouts, gamificationDB.predictions, gamificationDB.scoutAchievements],
    async () => {
      for (const scout of scouts) {
        const name = normalizeScoutProfileName(scout.name);
        const isSameScout = (item: { scoutName: string }) =>
          normalizeScoutProfileName(item.scoutName) === name;

        const localScout = (await gamificationDB.scouts.toArray()).find(
          item => normalizeScoutProfileName(item.name) === name
        );
        const local = {
          predictions: (await gamificationDB.predictions.toArray()).filter(isSameScout),
          achievements: (await gamificationDB.scoutAchievements.toArray()).filter(isSameScout),
        };
        const { status, payload: merged } = mergeProfile(
          { ...local, scout: localScout ?? scout },
          {
            scout,
            predictions: predictions.filter(isSameScout),
            achievements: achievements.filter(isSameScout),
          }
        );
        if (localScout && status === 'no-op') continue;

        // A newer prediction for the same match can have a different id, so remove the old one.
        const keptIds = new Set(merged.predictions.map(item => item.id));
        await gamificationDB.predictions.bulkDelete(
          local.predictions.map(item => item.id).filter(id => !keptIds.has(id))
        );
        if (localScout && localScout.name !== merged.scout.name) {
          await gamificationDB.scouts.delete(localScout.name);
        }
        await gamificationDB.scouts.put(merged.scout);
        await gamificationDB.predictions.bulkPut(merged.predictions);
        await gamificationDB.scoutAchievements.bulkPut(merged.achievements);
      }
    }
  );

  return scouts.length;
}
