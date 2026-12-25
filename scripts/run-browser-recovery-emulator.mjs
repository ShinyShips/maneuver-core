import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DownloadDetails } from 'firebase-tools/lib/emulator/downloadableEmulators.js';
import { createApp } from 'firebase-tools/lib/emulator/auth/server.js';
import { join } from 'node:path';
import { createFirebaseEmulatorRuntime } from './firebase-emulator-runtime.mjs';

const runtime = createFirebaseEmulatorRuntime();

const host = '127.0.0.1';
const rulesOnly = process.argv.includes('--rules');
async function run(projectId, authPort, firestorePort, task) {
  const app = await createApp(projectId);
  const auth = app.listen(authPort, host);
  await once(auth, 'listening');
  const child = spawn(
    join(runtime.environment.JAVA_HOME, 'bin', 'java'),
    [
      '-jar',
      DownloadDetails.firestore.downloadPath,
      '--host',
      host,
      '--port',
      String(firestorePort),
      '--project_id',
      projectId,
      '--rules',
      join(runtime.repoRoot, 'firestore.rules'),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const timeout = setTimeout(() => child.kill(), 60000);
  try {
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      let startup = '';
      child.once('exit', code => reject(new Error('Firestore exited ' + code + '\n' + startup)));
      for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', chunk => {
          if (startup.includes('Dev App Server is now running')) return;
          startup += chunk;
          if (startup.includes('Dev App Server is now running')) resolve();
        });
      }
    });
    clearTimeout(timeout);
    process.env.GCLOUD_PROJECT = projectId;
    process.env.FIRESTORE_EMULATOR_HOST = host + ':' + firestorePort;
    process.env.FIREBASE_AUTH_EMULATOR_HOST = host + ':' + authPort;
    if (rulesOnly) {
      Object.assign(process.env, {
        FIREBASE_PROJECT_ID: projectId,
        VITE_FIREBASE_FIRESTORE_EMULATOR_HOST: host,
        VITE_FIREBASE_FIRESTORE_EMULATOR_PORT: String(firestorePort),
        VITE_FIREBASE_AUTH_EMULATOR_HOST: host,
        VITE_FIREBASE_AUTH_EMULATOR_PORT: String(authPort),
      });
      await import('./remote-sync-firebase-rules-contract.mjs');
    } else return await task();
  } finally {
    clearTimeout(timeout);
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit');
      child.kill();
      await stopped;
    }
    auth.close();
    auth.closeAllConnections();
  }
}

if (process.argv.includes('--browser')) {
  if (rulesOnly || process.argv.includes('--workload'))
    throw new Error('Choose one recovery test mode.');
  await run('demo-browser-ui', 19095, 18084, () => import('./browser-recovery-playwright.mjs'));
} else if (process.argv.includes('--workload')) {
  if (rulesOnly) throw new Error('Use either --rules or --workload.');
  await run(
    'demo-recovery-workload',
    19096,
    18083,
    () => import('./browser-competition-workload.mjs')
  );
} else {
  const source = await run(
    'demo-browser-recovery',
    rulesOnly ? 19098 : 19099,
    rulesOnly ? 18081 : 18080,
    () => import('./browser-recovery-emulator.mjs')
  );
  if (!rulesOnly) {
    const { verifyImport } = await import('./browser-import-emulator.mjs');
    await run('demo-backup-destination', 19097, 18082, () => verifyImport(source.sourceBackupJson));
  }
}
