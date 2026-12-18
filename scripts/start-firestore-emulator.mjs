import { spawn } from 'node:child_process';
import { createFirebaseEmulatorRuntime } from './firebase-emulator-runtime.mjs';

let runtime;
try {
  runtime = createFirebaseEmulatorRuntime();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const child = spawn(
  runtime.firebaseCommand,
  [
    ...runtime.firebaseArguments,
    'emulators:start',
    '--only',
    'auth,firestore',
    '--project',
    'maneuver-dev',
  ],
  {
    cwd: runtime.repoRoot,
    env: runtime.environment,
    stdio: 'inherit',
  }
);

child.on('exit', code => {
  process.exit(code ?? 1);
});
