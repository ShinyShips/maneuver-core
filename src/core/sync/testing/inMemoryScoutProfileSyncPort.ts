import { normalizeScoutProfileName } from '../canonicalDocumentIdentity';
import { scoutProfilePayloadsEqual } from '../scoutProfileDocuments';
import type {
  ScoutProfileLocalChangeListener,
  ScoutProfileSyncPayload,
  ScoutProfileSyncPort,
} from '../scoutProfileSyncPort';

export class InMemoryScoutProfileSyncPort implements ScoutProfileSyncPort {
  private readonly profiles = new Map<string, ScoutProfileSyncPayload>();
  private readonly listeners = new Set<ScoutProfileLocalChangeListener>();

  async loadProfile(scoutName: string): Promise<ScoutProfileSyncPayload | undefined> {
    const payload = this.profiles.get(normalizeScoutProfileName(scoutName));
    return payload ? structuredClone(payload) : undefined;
  }

  async loadAllProfiles(): Promise<ScoutProfileSyncPayload[]> {
    return [...this.profiles.values()].map(payload => structuredClone(payload));
  }

  async applyRemoteProfile(payload: ScoutProfileSyncPayload): Promise<void> {
    this.store(payload);
  }

  async applyRemoteProfileIfUnchanged(
    payload: ScoutProfileSyncPayload,
    expectedLocal: ScoutProfileSyncPayload | undefined
  ): Promise<boolean> {
    const current = this.profiles.get(normalizeScoutProfileName(payload.scout.name));
    if (!scoutProfilePayloadsEqual(current, expectedLocal)) return false;
    this.store(payload);
    return true;
  }

  async deleteRemoteProfile(scoutName: string): Promise<void> {
    this.profiles.delete(normalizeScoutProfileName(scoutName));
  }

  async archiveProfile(scoutName: string, archive: (payload: ScoutProfileSyncPayload | undefined) => void): Promise<void> {
    const key = normalizeScoutProfileName(scoutName);
    const payload = this.profiles.get(key);
    archive(payload ? structuredClone(payload) : undefined);
    this.profiles.delete(key);
  }

  async renameProfile(currentName: string, replacementName: string): Promise<void> {
    const payload = await this.loadProfile(currentName);
    if (!payload) throw new Error('Local Scout profile was not found.');
    this.profiles.delete(normalizeScoutProfileName(currentName));
    this.store(renamePayload(payload, replacementName));
  }

  subscribeLocalChanges(listener: ScoutProfileLocalChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async saveLocalProfile(payload: ScoutProfileSyncPayload): Promise<void> {
    this.store(payload);
    for (const listener of this.listeners) listener(payload.scout.name);
  }

  private store(payload: ScoutProfileSyncPayload): void {
    this.profiles.set(normalizeScoutProfileName(payload.scout.name), structuredClone(payload));
  }
}

export function createInMemoryScoutProfileSyncPort(): InMemoryScoutProfileSyncPort {
  return new InMemoryScoutProfileSyncPort();
}

function renamePayload(
  payload: ScoutProfileSyncPayload,
  replacementName: string
): ScoutProfileSyncPayload {
  return {
    scout: { ...payload.scout, name: replacementName },
    predictions: payload.predictions.map(prediction => ({
      ...prediction,
      scoutName: replacementName,
    })),
    achievements: payload.achievements.map(achievement => ({
      ...achievement,
      scoutName: replacementName,
    })),
  };
}
