import path from 'node:path';
import { runContract } from './run-contract.mjs';

const repoRoot = process.cwd();

const fakeDbPath = path.join(
  repoRoot,
  'scripts/contracts/remote-sync-onboarding',
  'fake-database.ts'
);
const fakeScannerPath = path.join(
  repoRoot,
  'scripts/contracts/remote-sync-onboarding',
  'fake-scanner.tsx'
);
const entryPath = path.join(
  repoRoot,
  'scripts/contracts/remote-sync-onboarding',
  'remote-sync-onboarding-contract.tsx'
);

await runContract(entryPath, {
  aliases: [
    {
      find: '@/core/db/database',
      replacement: fakeDbPath,
    },
    {
      find: '@yudiel/react-qr-scanner',
      replacement: fakeScannerPath,
    },
  ],
});
console.log('Remote sync onboarding contract passed.');
