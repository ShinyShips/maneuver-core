import type { MatchPrediction, Scout, ScoutAchievement } from '@/core/types/gamification';
import { enqueueScoutProfileUpsert } from './canonicalDocumentQueue';

export interface ScoutProfileSyncPayload {
  scout: Scout;
  predictions: MatchPrediction[];
  achievements: ScoutAchievement[];
}

export type ScoutProfileLocalChangeListener = (scoutName: string) => void;

export interface ScoutProfileSyncPort {
  loadProfile(scoutName: string): Promise<ScoutProfileSyncPayload | undefined>;
  loadAllProfiles(): Promise<ScoutProfileSyncPayload[]>;
  applyRemoteProfile(payload: ScoutProfileSyncPayload): Promise<void>;
  /** Replace only if the complete local payload still matches the caller's read. */
  applyRemoteProfileIfUnchanged(
    payload: ScoutProfileSyncPayload,
    expectedLocal: ScoutProfileSyncPayload | undefined
  ): Promise<boolean>;
  deleteRemoteProfile(scoutName: string): Promise<void>;
  /** Remove a profile after `archive` has saved it. If it throws, nothing is removed. */
  archiveProfile(scoutName: string, archive: (payload: ScoutProfileSyncPayload | undefined) => void): Promise<void>;
  renameProfile(currentName: string, replacementName: string): Promise<void>;
  subscribeLocalChanges(listener: ScoutProfileLocalChangeListener): () => void;
}

let configuredPort: ScoutProfileSyncPort | undefined;
let unsubscribeLocalChanges: (() => void) | undefined;

export function configureScoutProfileSyncPort(port: ScoutProfileSyncPort): () => void {
  unsubscribeLocalChanges?.();
  configuredPort = port;
  unsubscribeLocalChanges = port.subscribeLocalChanges(scoutName => {
    // The profile is already saved, so there is nobody to report this to.
    enqueueScoutProfileUpsert(scoutName).catch(error =>
      console.error('This scout profile was saved but not queued to sync:', error)
    );
  });

  return () => {
    if (configuredPort !== port) return;
    unsubscribeLocalChanges?.();
    unsubscribeLocalChanges = undefined;
    configuredPort = undefined;
  };
}

export function getScoutProfileSyncPort(): ScoutProfileSyncPort {
  if (!configuredPort) {
    throw new Error('Scout-profile Remote sync is not configured for this application.');
  }
  return configuredPort;
}
