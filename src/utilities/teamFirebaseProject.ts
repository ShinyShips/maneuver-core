import JSON5 from 'json5';
import type { RemoteSyncFirebaseProjectConfig } from '@/core/sync/firebase';

const key = 'maneuver.utilities.firebaseProject';

// Accept the Web console's object literal without running pasted JavaScript.
export function parseTeamProject(text: string): RemoteSyncFirebaseProjectConfig {
  if (/private_key|service_account|BEGIN PRIVATE KEY/i.test(text)) {
    throw new Error('That looks like a private key. Use the Web app settings instead.');
  }
  let settings: Record<string, unknown>;
  try {
    const object = text
      .trim()
      .replace(/^(?:const|let|var)\s+firebaseConfig\s*=\s*/, '')
      .replace(/;\s*$/, '');
    settings = JSON5.parse(object);
  } catch {
    throw new Error('Copy just the firebaseConfig section, including both braces { }.');
  }
  if (
    !settings ||
    typeof settings !== 'object' ||
    'authEmulator' in settings ||
    'firestoreEmulator' in settings
  ) {
    throw new Error('Use the Web app settings for a hosted Firebase project.');
  }
  const { projectId, apiKey, authDomain, appId, storageBucket, messagingSenderId } = settings;
  if (
    typeof projectId !== 'string' ||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) ||
    typeof apiKey !== 'string' ||
    !apiKey.trim() ||
    apiKey === 'local-dev-api-key' ||
    typeof appId !== 'string' ||
    !appId.trim()
  ) {
    throw new Error('Check that you copied the projectId, apiKey and appId from your Web app.');
  }
  if (authDomain !== `${projectId}.firebaseapp.com`) {
    throw new Error('Use the original authDomain from this project’s Web app settings.');
  }
  return {
    projectId,
    apiKey,
    authDomain,
    appId,
    ...(typeof storageBucket === 'string' && { storageBucket }),
    ...(typeof messagingSenderId === 'string' && { messagingSenderId }),
  };
}

export function readTeamProject() {
  const saved = localStorage.getItem(key);
  if (!saved) return undefined;
  try {
    return parseTeamProject(saved);
  } catch {
    return undefined;
  }
}

export function saveTeamProject(project?: RemoteSyncFirebaseProjectConfig) {
  if (project) localStorage.setItem(key, JSON.stringify(project));
  else localStorage.removeItem(key);
}
