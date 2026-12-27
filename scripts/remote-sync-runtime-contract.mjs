import 'fake-indexeddb/auto';
import path from 'node:path';
import { runContract } from './run-contract.mjs';

const repoRoot = process.cwd();

const entryPath = path.join(
  repoRoot,
  'scripts/contracts/remote-sync-runtime',
  'remote-sync-runtime-contract.ts'
);

await runContract(entryPath);
console.log('Remote sync runtime contract passed.');
