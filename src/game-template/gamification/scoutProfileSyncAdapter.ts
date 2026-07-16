import type { ScoutProfileSyncPayload, ScoutProfileSyncPort } from '@/core/sync/scoutProfileSyncPort';
import { normalizeScoutProfileName } from '@/core/sync/canonicalDocumentIdentity';
import { gamificationDB } from './database';

export function createScoutProfileSyncAdapter(): ScoutProfileSyncPort {
  const listeners = new Set<(scoutName: string) => void>();
  let suppressLocalChanges = 0;
  const notify = (scoutName: string) => {
    if (suppressLocalChanges > 0 || !scoutName.trim()) return;
    for (const listener of listeners) listener(scoutName);
  };

  gamificationDB.scouts.hook('creating', (_key, scout) => notify(scout.name));
  gamificationDB.scouts.hook('updating', (changes, _key, scout) =>
    notify(readChangedString(changes, 'name', scout.name))
  );
  gamificationDB.predictions.hook('creating', (_key, prediction) => notify(prediction.scoutName));
  gamificationDB.predictions.hook('updating', (changes, _key, prediction) =>
    notify(readChangedString(changes, 'scoutName', prediction.scoutName))
  );
  gamificationDB.predictions.hook('deleting', (_key, prediction) => notify(prediction.scoutName));
  gamificationDB.scoutAchievements.hook('creating', (_key, achievement) =>
    notify(achievement.scoutName)
  );
  gamificationDB.scoutAchievements.hook('updating', (changes, _key, achievement) =>
    notify(readChangedString(changes, 'scoutName', achievement.scoutName))
  );
  gamificationDB.scoutAchievements.hook('deleting', (_key, achievement) =>
    notify(achievement.scoutName)
  );

  const withoutLocalChanges = async <T>(work: () => Promise<T>): Promise<T> => {
    suppressLocalChanges += 1;
    try {
      return await work();
    } finally {
      suppressLocalChanges -= 1;
    }
  };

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
      const normalizedName = normalizeScoutProfileName(payload.scout.name);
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
              scouts.filter(item => normalizeScoutProfileName(item.name) === normalizedName).map(item => item.name)
            ),
            gamificationDB.predictions.bulkDelete(
              predictions.filter(item => normalizeScoutProfileName(item.scoutName) === normalizedName).map(item => item.id)
            ),
            gamificationDB.scoutAchievements.bulkDelete(
              achievements
                .filter(item => normalizeScoutProfileName(item.scoutName) === normalizedName)
                .map(item => [item.scoutName, item.achievementId] as [string, string])
            ),
          ]);
          await gamificationDB.scouts.put(payload.scout);
          if (payload.predictions.length) await gamificationDB.predictions.bulkPut(payload.predictions);
          if (payload.achievements.length) await gamificationDB.scoutAchievements.bulkPut(payload.achievements);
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
            scouts.filter(item => normalizeScoutProfileName(item.name) === normalizedName).map(item => item.name)
          ),
          gamificationDB.predictions.bulkDelete(
            predictions.filter(item => normalizeScoutProfileName(item.scoutName) === normalizedName).map(item => item.id)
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
    async renameProfile(currentName, replacementName) {
      const payload = await loadProfile(currentName);
      if (!payload) throw new Error('Local Scout profile was not found.');
      if (await loadProfile(replacementName)) {
        throw new Error('The replacement Scout name already exists locally.');
      }
      await withoutLocalChanges(async () => {
        await deleteProfile(currentName);
        await applyRemoteProfile({
          scout: { ...payload.scout, name: replacementName },
          predictions: payload.predictions.map(item => ({ ...item, scoutName: replacementName })),
          achievements: payload.achievements.map(item => ({ ...item, scoutName: replacementName })),
        });
      });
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
