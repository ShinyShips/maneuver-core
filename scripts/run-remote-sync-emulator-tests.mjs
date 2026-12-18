import { spawn } from 'node:child_process';
import { platform } from 'node:os';
import { createFirebaseEmulatorRuntime } from './firebase-emulator-runtime.mjs';

let runtime;
try {
  runtime = createFirebaseEmulatorRuntime();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const npmExecutable = platform() === 'win32' ? 'npm.cmd' : 'npm';
const testCommand = [
  `${npmExecutable} run test:remote-sync:firebase-rules`,
  `${npmExecutable} run test:remote-sync:firebase-locks`,
  `${npmExecutable} run smoke:remote-sync:emulator`,
].join(' && ');

const child = spawn(
  runtime.firebaseCommand,
  [
    ...runtime.firebaseArguments,
    'emulators:exec',
    '--only',
    'auth,firestore',
    '--project',
    'maneuver-dev',
    testCommand,
  ],
  {
    cwd: runtime.repoRoot,
    env: runtime.environment,
    stdio: 'inherit',
  }
);

child.on('exit', code => process.exit(code ?? 1));
