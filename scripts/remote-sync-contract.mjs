import path from 'node:path';
import { runContract } from './run-contract.mjs';

const repoRoot = process.cwd();

const fakeDbPath = path.join(repoRoot, 'scripts/contracts/remote-sync', 'fake-database.ts');
const entryPath = path.join(repoRoot, 'scripts/contracts/remote-sync', 'remote-sync-contract.ts');

await runContract(entryPath, {
  aliases: [
    {
      find: '@/core/db/database',
      replacement: fakeDbPath,
    },
  ],
});
