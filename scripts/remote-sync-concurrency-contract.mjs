import path from 'node:path';
import { runContract } from './run-contract.mjs';

await runContract('scripts/contracts/remote-sync/remoteSyncConcurrency.test.ts', {
  aliases: [
    {
      find: '@/core/db/database',
      replacement: path.resolve('scripts/contracts/remote-sync/fake-database.ts'),
    },
  ],
});
