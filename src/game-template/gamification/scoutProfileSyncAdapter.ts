import Dexie, { type Transaction } from 'dexie';
import type {
  ScoutProfileSyncPayload,
  ScoutProfileSyncPort,
} from '@/core/sync/scoutProfileSyncPort';
import { normalizeScoutProfileName } from '@/core/sync/canonicalDocumentIdentity';
import { scoutProfilePayloadsEqual } from '@/core/sync/scoutProfileDocuments';
import { gamificationDB } from './database';

export function createScoutProfileSyncAdapter(): ScoutProfileSyncPort {
  const listeners = new Set<(scoutName: string) => void>();
  const remoteTransactions = new WeakSet<Transaction>();
  const notify = (scoutName: string, transaction: Transaction) => {
    if (!scoutName.trim()) return;
    for (let current: Transaction | undefined = transaction; current; current = current.parent) {
      if (remoteTransactions.has(current)) return;
    }
    // Queue the name only after the profile is saved. Changes received from the team are
    // skipped above, but a local edit made at the same time is still queued.
    transaction.on('complete', () => {
      for (const listener of listeners) listener(scoutName);
    });
  };

  gamificationDB.scouts.hook('creating', (_key, scout, transaction) => notify(scout.name, transaction));
  gamificationDB.scouts.hook('updating', (changes, _key, scout, transaction) =>
    notify(readChangedString(changes, 'name', scout.name), transaction)
  );
  gamificationDB.predictions.hook('creating', (_key, prediction, transaction) => notify(prediction.scoutName, transaction));
  gamificationDB.predictions.hook('updating', (changes, _key, prediction, transaction) =>
    notify(readChangedString(changes, 'scoutName', prediction.scoutName), transaction)
  );
  gamificationDB.predictions.hook('deleting', (_key, prediction, transaction) => notify(prediction.scoutName, transaction));
  gamificationDB.scoutAchievements.hook('creating', (_key, achievement, transaction) =>
    notify(achievement.scoutName, transaction)
  );
  gamificationDB.scoutAchievements.hook('updating', (changes, _key, achievement, transaction) =>
    notify(readChangedString(changes, 'scoutName', achievement.scoutName), transaction)
  );
  gamificationDB.scoutAchievements.hook('deleting', (_key, achievement, transaction) =>
    notify(achievement.scoutName, transaction)
  );

  const withoutLocalChanges = <T>(work: () => Promise<T>): Promise<T> =>
    gamificationDB.transaction('rw',
      [gamificationDB.scouts, gamificationDB.predictions, gamificationDB.scoutAchievements],
      () => {
        remoteTransactions.add(Dexie.currentTransaction!);
        return work();
      });

  const loadProfile = async (scoutName: string): Promise<ScoutProfileSyncPayload | undefined> => {
    const normalizedName = normalizeScoutProfileName(scoutName);
    const scout = (await gamificationDB.scouts.toArray()).find(
      candidate => normalizeScoutProfileName(candidate.name) === normalizedName
    );
    if (!scout) return undefined;
    const [predictions, achievements] = await Promise.all([
      gamificationDB.predictions.toArray(),
      gamificationDB.scoutAchievements.toArray(),
    ]);
    return {
      scout,
      predictions: predictions.filter(
        prediction => normalizeScoutProfileName(prediction.scoutName) === normalizedName
      ),
      achievements: achievements.filter(
        achievement => normalizeScoutProfileName(achievement.scoutName) === normalizedName
      ),
    };
  };

  const applyRemoteProfile = (payload: ScoutProfileSyncPayload): Promise<void> =>
    withoutLocalChanges(async () => {
      await gamificationDB.transaction(
        'rw',
        [gamificationDB.scouts, gamificationDB.predictions, gamificationDB.scoutAchievements],
        async () => {
          await deleteProfile(payload.scout.name);
          await gamificationDB.scouts.put(payload.scout);
          if (payload.predictions.length)
            await gamificationDB.predictions.bulkPut(payload.predictions);
          if (payload.achievements.length)
            await gamificationDB.scoutAchievements.bulkPut(payload.achievements);
        }
      );
    });

  const deleteProfile = async (scoutName: string): Promise<void> => {
    const normalizedName = normalizeScoutProfileName(scoutName);
    await gamificationDB.transaction(
      'rw',
      [gamificationDB.scouts, gamificationDB.predictions, gamificationDB.scoutAchievements],
      async () => {
        const [scouts, predictions, achievements] = await Promise.all([
          gamificationDB.scouts.toArray(),
          gamificationDB.predictions.toArray(),
          gamificationDB.scoutAchievements.toArray(),
        ]);
        await Promise.all([
          gamificationDB.scouts.bulkDelete(
            scouts
              .filter(item => normalizeScoutProfileName(item.name) === normalizedName)
              .map(item => item.name)
          ),
          gamificationDB.predictions.bulkDelete(
            predictions
              .filter(item => normalizeScoutProfileName(item.scoutName) === normalizedName)
              .map(item => item.id)
          ),
          gamificationDB.scoutAchievements.bulkDelete(
            achievements
              .filter(item => normalizeScoutProfileName(item.scoutName) === normalizedName)
              .map(item => [item.scoutName, item.achievementId] as [string, string])
          ),
        ]);
      }
    );
  };

  return {
    loadProfile,
    async loadAllProfiles() {
      const scouts = await gamificationDB.scouts.toArray();
      return (await Promise.all(scouts.map(scout => loadProfile(scout.name)))).filter(
        (payload): payload is ScoutProfileSyncPayload => payload !== undefined
      );
    },
    applyRemoteProfile,
    applyRemoteProfileIfUnchanged: (payload, expectedLocal) => withoutLocalChanges(async () => {
      const current = await loadProfile(payload.scout.name);
      if (!scoutProfilePayloadsEqual(current, expectedLocal)) return false;
      await applyRemoteProfile(payload);
      return true;
    }),
    deleteRemoteProfile: scoutName => withoutLocalChanges(() => deleteProfile(scoutName)),
    archiveProfile: (scoutName, archive) => withoutLocalChanges(async () => {
      archive(await loadProfile(scoutName));
      await deleteProfile(scoutName);
    }),
    async renameProfile(currentName, replacementName) {
      await withoutLocalChanges(() =>
        gamificationDB.transaction(
          'rw',
          [gamificationDB.scouts, gamificationDB.predictions, gamificationDB.scoutAchievements],
          async () => {
            const payload = await loadProfile(currentName);
            if (!payload) throw new Error('Local Scout profile was not found.');
            if (await loadProfile(replacementName)) {
              throw new Error('The replacement Scout name already exists locally.');
            }
            await deleteProfile(currentName);
            await applyRemoteProfile({
              scout: { ...payload.scout, name: replacementName },
              predictions: payload.predictions.map(item => ({
                ...item,
                scoutName: replacementName,
              })),
              achievements: payload.achievements.map(item => ({
                ...item,
                scoutName: replacementName,
              })),
            });
          }
        )
      );
    },
    subscribeLocalChanges(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function readChangedString(changes: object, key: string, fallback: string): string {
  const value = (changes as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : fallback;
}
