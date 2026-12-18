import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { platform } from 'node:os';
import { fileURLToPath } from 'node:url';

export function createFirebaseEmulatorRuntime() {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const localJavaRoot = join(repoRoot, '.local-tools', 'temurin21-jre');
  const javaName = platform() === 'win32' ? 'java.exe' : 'java';
  const installedJava = process.env.JAVA_HOME && join(process.env.JAVA_HOME, 'bin', javaName);
  const javaExecutable = findFile(localJavaRoot, javaName) ??
    (installedJava && existsSync(installedJava) ? installedJava : undefined);

  if (!javaExecutable) {
    throw new Error(
      'Java 21 was not found. Install Java 21 or place a portable JRE under .local-tools/temurin21-jre.'
    );
  }

  const firebaseCli = join(
    repoRoot,
    'node_modules',
    'firebase-tools',
    'lib',
    'bin',
    'firebase.js'
  );

  if (!existsSync(firebaseCli)) {
    throw new Error('firebase-tools was not found. Run npm install first.');
  }

  const javaBin = dirname(javaExecutable);
  return {
    repoRoot,
    firebaseCommand: process.execPath,
    firebaseArguments: [firebaseCli],
    environment: {
      ...process.env,
      FIREBASE_CLI_DISABLE_UPDATE_CHECK: 'true',
      JAVA_HOME: resolve(javaBin, '..'),
      PATH: `${javaBin}${platform() === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}`,
    },
  };
}

function findFile(root, fileName) {
  if (!existsSync(root)) return null;

  for (const entry of readdirSync(root)) {
    const fullPath = join(root, entry);
    const stats = statSync(fullPath);
    if (stats.isDirectory()) {
      const found = findFile(fullPath, fileName);
      if (found) return found;
    } else if (entry === fileName) {
      return fullPath;
    }
  }

  return null;
}
